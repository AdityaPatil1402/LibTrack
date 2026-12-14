import { z } from 'zod';

/** Shared paging query fields for list endpoints. */
export const pagingFields = {
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};
export const escapeLike = (value) => value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
export const pageInfo = (total, page, pageSize) => ({ page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
