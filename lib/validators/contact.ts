import { z } from 'zod';

// Accepts E.164 (+15125550100) or common US formats (5125550100, 512-555-0100, (512) 555-0100)
const phoneSchema = z
  .string()
  .min(1, 'Phone is required')
  .refine(
    (val) => /^\+?1?[\s\-.]?\(?\d{3}\)?[\s\-.]?\d{3}[\s\-.]?\d{4}$/.test(val.trim()),
    { message: 'Invalid phone number. Use E.164 (+15125550100) or US format (512-555-0100)' }
  );

export const CreateContactSchema = z.object({
  first_name:   z.string().min(1, 'First name is required'),
  last_name:    z.string().min(1, 'Last name is required'),
  phone:        phoneSchema,
  email:        z.string().email('Invalid email address').optional().or(z.literal('')),
  fico_score:   z.number().int().min(300).max(850).optional(),
  loan_type:    z.enum(['FHA', 'VA', 'Conv', 'Jumbo']).optional(),
  loan_balance: z.number().positive('Loan balance must be positive').optional(),
  tags:         z.array(z.string().min(1)).max(10, 'Maximum 10 tags allowed').optional(),
});

export const UpdateContactSchema = CreateContactSchema.partial();

export type CreateContactInput = z.infer<typeof CreateContactSchema>;
export type UpdateContactInput = z.infer<typeof UpdateContactSchema>;
