/**
 * 形状唯一的单线图标（设计合约 §9：1.4–1.6px 线宽、currentColor、不用 filled）。
 * 目前只有 header 的搜寻入口与列表页表单用到同一个放大镜。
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
