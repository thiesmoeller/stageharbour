# Receipt vault

This module provides server-side receipt upload and download. A new random
32-byte data key encrypts each receipt with AES-256-GCM. The key provider wraps
the data key independently of receipt storage. The workspace, receipt ID,
owner, media type and envelope version are authenticated. Receipts may be PDF,
PNG or JPEG and are limited to 10 MiB. The server assigns the receipt ID and
records the authenticated uploader as its owner.

## Deployment dependencies

- Supply principals from verified server sessions. Resolve membership against
  the authoritative records for the requested workspace on every call. Return
  the finance role only for staff with explicit receipt access.
- Use an external key management service or hardware-backed key provider.
  Require the supplied context for both wrapping and unwrapping. Keep key
  management credentials and permissions separate from receipt storage.
  Preserve access to older wrapping keys while their receipts remain in
  retention. The adapter may embed a key ID in the wrapped key bytes.
- Configure private immutable storage scoped to workspace and receipt ID.
  Implement atomic create and private read. Restrict its service identity and
  preserve these controls for backups. The envelope contains the owner ID and
  media type as authenticated metadata alongside encrypted receipt bytes.
- Configure an inspector that validates the entire file against its detected
  format and performs malware scanning. Accept only files the inspector can
  fully inspect, with bounded parser resources. Rejections and unavailable
  inspection prevent storage.
- Provide a durable access audit sink and protect it against unauthorized
  alteration. Record workspace, receipt, actor and owner IDs and a timestamp.
  The vault waits for the audit write before releasing the bytes.
- Use the separate finance service for authenticated downloads. Apply request body
  limits before buffering uploads. Serve receipt responses as attachments with
  private, no-store caching and content type sniffing disabled. Keep plaintext
  bytes and data keys out of logs, traces and error responses. Map denied and
  missing receipts to an indistinguishable external response.

The repository supplies the vault and tests with fictional data. The isolated API factory requires production adapters and a separate deployment before use.
