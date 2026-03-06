import { z } from 'zod';

export const WorkflowNodeSchema = z.object({
  id:     z.string().min(1),
  type:   z.enum(['sms', 'wait', 'condition']),
  label:  z.string().min(1),
  config: z.record(z.unknown()),
});

export const CreateWorkflowSchema = z.object({
  name:   z.string().min(1, 'Workflow name is required'),
  nodes:  z.array(WorkflowNodeSchema).optional(),
  status: z.enum(['active', 'paused', 'draft']).optional(),
});

export const UpdateWorkflowSchema = CreateWorkflowSchema.partial();

export const EnrollContactSchema = z.object({
  contact_id: z.string().uuid('contact_id must be a valid UUID'),
});

export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>;
export type CreateWorkflowInput = z.infer<typeof CreateWorkflowSchema>;
export type UpdateWorkflowInput = z.infer<typeof UpdateWorkflowSchema>;
