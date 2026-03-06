import { z } from 'zod';

const RecipientFilterSchema = z.object({
  tags:      z.array(z.string()).optional(),
  fico_min:  z.number().int().min(300).max(850).optional(),
  fico_max:  z.number().int().min(300).max(850).optional(),
  loan_type: z.enum(['FHA', 'VA', 'Conv', 'Jumbo']).optional(),
}).optional();

export const CreateCampaignSchema = z.object({
  name:             z.string().min(1, 'Campaign name is required').max(100),
  message_body:     z.string().min(1, 'Message body is required').max(1600),
  recipient_filter: RecipientFilterSchema,
  scheduled_at:     z
    .string()
    .datetime({ message: 'scheduled_at must be a valid ISO 8601 datetime string' })
    .refine(
      (val) => new Date(val) > new Date(),
      { message: 'scheduled_at must be in the future' }
    )
    .optional(),
});

export const UpdateCampaignSchema = CreateCampaignSchema.partial();

export type RecipientFilter = z.infer<typeof RecipientFilterSchema>;
export type CreateCampaignInput = z.infer<typeof CreateCampaignSchema>;
export type UpdateCampaignInput = z.infer<typeof UpdateCampaignSchema>;
