import { allowFinance, type FinanceSession } from '../access.js';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';

const version = 1;
const maxReceiptBytes = 10 * 1024 * 1024;
const maxWrappedKeyBytes = 16 * 1024;
const identifier = /^[a-zA-Z0-9_-]{1,128}$/;
const receiptIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpegSignature = Buffer.from([0xff, 0xd8, 0xff]);
const pdfSignature = Buffer.from('%PDF-');

type ReceiptMediaType = 'application/pdf' | 'image/png' | 'image/jpeg';

export interface ReceiptPrincipal {
  workspaceId: string;
  actorId: string;
}

export interface ReceiptAddress {
  workspaceId: string;
  receiptId: string;
}

interface ReceiptMetadata extends ReceiptAddress {
  ownerId: string;
  mediaType: ReceiptMediaType;
}

export interface ReceiptEnvelope {
  version: 1;
  ownerId: string;
  mediaType: ReceiptMediaType;
  wrappedKey: Buffer;
  nonce: Buffer;
  tag: Buffer;
  ciphertext: Buffer;
}

export interface ReceiptKeyProvider {
  wrapKey(key: Buffer, context: Buffer): Promise<Buffer>;
  /** Return an independently owned buffer. The vault clears it after use. */
  unwrapKey(wrappedKey: Buffer, context: Buffer): Promise<Buffer>;
}

export interface PrivateReceiptStore {
  /** Atomically create an immutable, privately stored object at this address. */
  create(address: ReceiptAddress, envelope: ReceiptEnvelope): Promise<void>;
  read(address: ReceiptAddress): Promise<ReceiptEnvelope | null>;
}

export interface ReceiptVaultDependencies {
  keys: ReceiptKeyProvider;
  store: PrivateReceiptStore;
  // Resolve the current request's verified session independently of the claimed principal.
  session(principal: ReceiptPrincipal): Promise<FinanceSession | null>;
  /** Return true only after structural validation and malware scanning both pass. */
  inspect(bytes: Buffer, mediaType: ReceiptMediaType): Promise<boolean>;
  /** Resolve only after the access event has been durably recorded. */
  auditRead(event: ReceiptPrincipal & ReceiptAddress & { ownerId: string }): Promise<void>;
}

export class ReceiptVaultError extends Error {
  constructor(readonly code: 'denied' | 'invalid-receipt' | 'unavailable') {
    super(code);
    this.name = 'ReceiptVaultError';
  }
}

function authenticatedContext(metadata: ReceiptMetadata): Buffer {
  return Buffer.from(JSON.stringify([
    'receipt-vault', version, metadata.workspaceId, metadata.receiptId, metadata.ownerId, metadata.mediaType,
  ]));
}

function sniffMediaType(bytes: Buffer): ReceiptMediaType | null {
  if (bytes.subarray(0, pdfSignature.length).equals(pdfSignature)) return 'application/pdf';
  if (bytes.subarray(0, pngSignature.length).equals(pngSignature)) return 'image/png';
  if (bytes.subarray(0, jpegSignature.length).equals(jpegSignature)) return 'image/jpeg';
  return null;
}

function isBufferWithin(value: unknown, min: number, max = min): value is Buffer {
  return Buffer.isBuffer(value) && value.length >= min && value.length <= max;
}

function validEnvelope(envelope: ReceiptEnvelope | null): envelope is ReceiptEnvelope {
  return !!envelope && envelope.version === version &&
    typeof envelope.ownerId === 'string' && identifier.test(envelope.ownerId) &&
    ['application/pdf', 'image/png', 'image/jpeg'].includes(envelope.mediaType) &&
    isBufferWithin(envelope.wrappedKey, 1, maxWrappedKeyBytes) &&
    isBufferWithin(envelope.nonce, 12) &&
    isBufferWithin(envelope.tag, 16) &&
    isBufferWithin(envelope.ciphertext, 1, maxReceiptBytes);
}

export class ReceiptVault {
  constructor(private readonly dependencies: ReceiptVaultDependencies) {}

  async upload(principal: ReceiptPrincipal, input: Uint8Array): Promise<{ receiptId: string }> {
    const { workspaceId, actorId } = principal;
    const bytes = input instanceof Uint8Array && input.byteLength > 0 && input.byteLength <= maxReceiptBytes
      ? Buffer.from(input)
      : null;
    let key: Buffer | undefined;
    let inspectionBytes: Buffer | undefined;
    try {
      await this.requireMembership({ workspaceId, actorId });
      const mediaType = bytes && sniffMediaType(bytes);
      if (!bytes || !mediaType) throw new ReceiptVaultError('invalid-receipt');
      inspectionBytes = Buffer.from(bytes);
      if (await this.dependencies.inspect(inspectionBytes, mediaType) !== true || !inspectionBytes.equals(bytes)) {
        throw new ReceiptVaultError('invalid-receipt');
      }

      const receiptId = randomUUID();
      const address = { workspaceId, receiptId };
      const context = authenticatedContext({ ...address, ownerId: actorId, mediaType });
      key = randomBytes(32);
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      cipher.setAAD(context);
      const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
      const wrappedKey = await this.dependencies.keys.wrapKey(key, context);
      if (!isBufferWithin(wrappedKey, 1, maxWrappedKeyBytes)) throw new ReceiptVaultError('unavailable');
      key.fill(0);
      key = undefined;

      await this.dependencies.store.create(address, {
        version, mediaType, ownerId: actorId, wrappedKey, nonce, tag: cipher.getAuthTag(), ciphertext,
      });
      return { receiptId };
    } catch (error) {
      throw error instanceof ReceiptVaultError ? error : new ReceiptVaultError('unavailable');
    } finally {
      key?.fill(0);
      bytes?.fill(0);
      inspectionBytes?.fill(0);
    }
  }

  async download(
    principal: ReceiptPrincipal,
    receiptId: string,
  ): Promise<{ mediaType: ReceiptMediaType; bytes: Buffer }> {
    const { workspaceId, actorId } = principal;
    let key: Buffer | undefined;
    let plaintext: Buffer | undefined;
    let finalBlock: Buffer | undefined;
    try {
      const session = await this.requireMembership({ workspaceId, actorId });
      if (typeof receiptId !== 'string' || !receiptIdPattern.test(receiptId)) throw new ReceiptVaultError('denied');
      const address = { workspaceId, receiptId };
      const envelope = await this.dependencies.store.read(address);
      if (!validEnvelope(envelope) || !allowFinance(session, {
        workspaceId, action: 'receipt', ownerId: envelope.ownerId,
      }, Date.now())) {
        throw new ReceiptVaultError('denied');
      }
      const { ownerId, mediaType, wrappedKey, nonce, tag, ciphertext } = envelope;
      const context = authenticatedContext({ workspaceId, receiptId, ownerId, mediaType });
      key = await this.dependencies.keys.unwrapKey(wrappedKey, context);
      if (!isBufferWithin(key, 32)) throw new ReceiptVaultError('unavailable');
      const decipher = createDecipheriv('aes-256-gcm', key, nonce);
      decipher.setAAD(context);
      decipher.setAuthTag(tag);
      plaintext = decipher.update(ciphertext);
      finalBlock = decipher.final();
      key.fill(0);
      key = undefined;

      await this.dependencies.auditRead({ workspaceId, receiptId, actorId, ownerId });
      return { mediaType, bytes: Buffer.concat([plaintext, finalBlock]) };
    } catch (error) {
      throw error instanceof ReceiptVaultError ? error : new ReceiptVaultError('unavailable');
    } finally {
      if (Buffer.isBuffer(key)) key.fill(0);
      plaintext?.fill(0);
      finalBlock?.fill(0);
    }
  }

  private async requireMembership(principal: ReceiptPrincipal): Promise<FinanceSession> {
    const { workspaceId, actorId } = principal;
    if (typeof workspaceId !== 'string' || !identifier.test(workspaceId) ||
      typeof actorId !== 'string' || !identifier.test(actorId)) {
      throw new ReceiptVaultError('denied');
    }
    const session = await this.dependencies.session({ workspaceId, actorId });
    if (!session || actorId !== session.actorId ||
        !allowFinance(session, { workspaceId, action: 'overview' }, Date.now())) {
      throw new ReceiptVaultError('denied');
    }
    return session;
  }
}
