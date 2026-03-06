import { z } from 'zod';

export const SendMessageSchema = z.object({
  body: z
    .string()
    .min(1, 'Message body cannot be empty')
    .max(1600, 'Message body cannot exceed 1600 characters'),
});

export type SendMessageInput = z.infer<typeof SendMessageSchema>;
