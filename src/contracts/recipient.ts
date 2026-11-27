/**
 * Recipient：收货信息（D-10）。
 *
 * 需求原文没有定义配送信息，但 B 规则收取运费，所以确认页必须收最小的
 * 三项：收件人姓名、手机、地址。三者都是单行文本、必填、**不校验格式**
 * （没有真实物流，格式校验是伪需求），只限制长度上限，与领域层一致。
 *
 * 关键约束（D-10）：agent 全程不接触个资——`recipient` 不在任何 MCP 工具
 * 参数里，只出现在「人在网页点确认」的 REST 端点请求体中。
 */

import { z } from 'zod';

/** 与 `src/domain/cart-service.ts` 的长度上限一致，接口层先给出 400 而不是 500。 */
export const RECIPIENT_MAX_LENGTHS = {
  name: 100,
  phone: 40,
  address: 300,
  email: 254,
} as const;

export const recipientSchema = z.strictObject({
  name: z.string().trim().min(1).max(RECIPIENT_MAX_LENGTHS.name),
  phone: z.string().trim().min(1).max(RECIPIENT_MAX_LENGTHS.phone),
  address: z.string().trim().min(1).max(RECIPIENT_MAX_LENGTHS.address),
  /** 选填，仅用于找回与收据副本；刻意不做格式校验。 */
  email: z.string().trim().max(RECIPIENT_MAX_LENGTHS.email).optional(),
});

export type RecipientDto = z.infer<typeof recipientSchema>;

/** 收据上展示的个资永远是掩码后的（ADR 0003：成交前后不显示完整个资）。 */
export const maskedRecipientSchema = z.object({
  name: z.string(),
  phone: z.string(),
  address: z.string(),
  email: z.string().nullable(),
});

export type MaskedRecipient = z.infer<typeof maskedRecipientSchema>;
