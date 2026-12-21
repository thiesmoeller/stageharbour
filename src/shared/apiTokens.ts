import { z } from 'zod';

export const apiTokenScopeSchema = z.enum(['read', 'write']);
export type ApiTokenScope = z.infer<typeof apiTokenScopeSchema>;

export const apiTokenFinanceScopeSchema = z.enum(['none', 'read', 'write']);
export type ApiTokenFinanceScope = z.infer<typeof apiTokenFinanceScopeSchema>;

export const apiTokenSummarySchema = z.object({
  id: z.guid(),
  label: z.string(),
  tokenPrefix: z.string(),
  scope: apiTokenScopeSchema,
  financeScope: apiTokenFinanceScopeSchema.default('none'),
  expiresAt: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type ApiTokenSummary = z.infer<typeof apiTokenSummarySchema>;

export const apiTokenListSchema = z.object({
  mcpUrl: z.string(),
  tokens: z.array(apiTokenSummarySchema),
});
export type ApiTokenList = z.infer<typeof apiTokenListSchema>;

export const createApiTokenBodySchema = z.object({
  label: z.string().trim().min(1).max(120),
  scope: apiTokenScopeSchema.default('write'),
  financeScope: apiTokenFinanceScopeSchema.default('none'),
  expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
}).strict();
export type CreateApiTokenBody = z.infer<typeof createApiTokenBodySchema>;

export const createdApiTokenSchema = apiTokenSummarySchema.extend({
  token: z.string(),
  mcpUrl: z.string(),
});
export type CreatedApiToken = z.infer<typeof createdApiTokenSchema>;
