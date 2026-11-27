/**
 * 收货四字段的共用输入区（手动填写与地址表单同一套）。
 *
 * 字段定义、必填/选填、长度上限全部来自 `CheckoutFieldViewModel`（最终来自
 * `RECIPIENT_MAX_LENGTHS`）；这里只负责渲染与把错误就近放在输入框下方。
 * `maxLength` 是浏览器层的同一份上限（原型 checkout-v2.html:1063-1078），
 * 不做任何格式校验：没有手机 regex、没有 Email regex，错误只可能是
 * 「必填未填」或「超过长度」。
 */

import type {
  CheckoutFieldId,
  CheckoutFieldViewModel,
  CheckoutRecipientValues,
} from '../../../_view-models/checkout';

export interface RecipientFieldsProps {
  fields: readonly CheckoutFieldViewModel[];
  values: CheckoutRecipientValues;
  /** 逐字段错误；null / 缺省 = 这个字段不显示错误。 */
  errors?: Partial<Record<CheckoutFieldId, string | null>>;
  onChange: (id: CheckoutFieldId, value: string) => void;
  /** 同一页可能有手动表单与地址表单，前缀保证 id 不撞。 */
  idPrefix: string;
}

export function RecipientFields({
  fields,
  values,
  errors = {},
  onChange,
  idPrefix,
}: RecipientFieldsProps) {
  return (
    <>
      {fields.map((field) => {
        const inputId = `${idPrefix}-${field.id}`;
        const errorId = `${inputId}-error`;
        const error = errors[field.id] ?? null;

        return (
          <label key={field.id} className="flex flex-col gap-1.5">
            <span className="flex items-baseline justify-between gap-2">
              <span className="text-meta font-semibold tracking-[0.02em] text-cocoa">
                {field.label}
              </span>
              <span className="text-label tracking-[0.02em] text-mut">
                {field.requirement}
              </span>
            </span>
            <input
              id={inputId}
              data-checkout-field={field.id}
              type={field.type}
              inputMode={field.inputMode}
              autoComplete={field.autoComplete}
              placeholder={field.placeholder}
              maxLength={field.maxLength}
              value={values[field.id]}
              onChange={(event) => onChange(field.id, event.target.value)}
              aria-required={field.required}
              aria-invalid={error !== null}
              aria-describedby={error !== null ? errorId : undefined}
              className="h-tap w-full rounded-ds border border-edge bg-card px-3 text-copy text-brown-ink transition-colors placeholder:text-mut focus-visible:border-brand-orange aria-invalid:border-save"
            />
            {error !== null ? (
              <span
                id={errorId}
                role="alert"
                className="text-meta leading-[1.5] font-medium text-save"
              >
                {error}
              </span>
            ) : null}
          </label>
        );
      })}
    </>
  );
}
