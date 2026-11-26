import { z } from 'zod';
import { categories, priorities, statuses } from '../shared/domain.js';

const email = z
  .email()
  .max(254)
  .transform((s) => s.toLowerCase());
const password = z
  .string()
  .min(10, 'Use at least 10 characters.')
  .max(72, 'Use no more than 72 characters.')
  .refine((s) => Buffer.byteLength(s, 'utf8') <= 72, 'Password must be at most 72 UTF-8 bytes.');
export const registerSchema = z
  .object({ name: z.string().trim().min(2).max(80), email, password })
  .strict();
export const loginSchema = z.object({ email, password: z.string().min(1).max(200) }).strict();
export const ticketSchema = z
  .object({
    title: z.string().trim().min(5).max(160),
    description: z.string().trim().min(10).max(5000),
    category: z.enum(categories),
    priority: z.enum(priorities).default('medium'),
  })
  .strict();
export const updateSchema = ticketSchema
  .partial()
  .extend({ status: z.enum(statuses).optional(), version: z.number().int().positive() })
  .strict()
  .refine(
    (v) => Object.keys(v).some((k) => k !== 'version'),
    'Provide at least one field to change.',
  );
export const querySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(10),
    status: z.enum(statuses).optional(),
    priority: z.enum(priorities).optional(),
    search: z.string().trim().max(100).default(''),
    sort: z.enum(['newest', 'oldest', 'priority']).default('newest'),
  })
  .strict();
export const commentSchema = z.object({ body: z.string().trim().min(1).max(2000) }).strict();
export const idSchema = z.uuid();
export const deleteSchema = z.object({ version: z.number().int().positive() }).strict();
