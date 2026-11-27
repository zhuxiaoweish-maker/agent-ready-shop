/**
 * 形状唯一的单线图标（设计合约 §9：1.4–1.6px 线宽、currentColor、不用 filled）。
 * 搜寻：header 入口与列表页表单；会员/购物车：页头动作区（spec 0005）。
 * SVG 路径逐字取自 docs/prototypes/header-actions/header-actions.html §03/§04/§06。
 */
export function SearchIcon({ className }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="7" cy="7" r="4.6" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M10.5 10.5 14 14"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 頁頭會員中心佔位圖示（原型 §02/§06）：22×22、viewBox 24、stroke 1.6。 */
export function MemberIcon({ className }: { className?: string }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="8" r="3.4" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M5 20c.6-3.6 3.4-5.6 7-5.6s6.4 2 7 5.6"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 頁頭購物車圖示（原型 §02/§06）：22×22、viewBox 24、stroke 1.6。 */
export function CartIcon({ className }: { className?: string }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M6.2 8h11.6l-.8 11.2a1.6 1.6 0 0 1-1.6 1.5H8.6A1.6 1.6 0 0 1 7 19.2L6.2 8Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M9 9V6.8a3 3 0 0 1 6 0V9"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}
