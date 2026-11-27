/**
 * Tailwind v4 的 PostCSS 入口。
 *
 * v4 不再需要 tailwind.config.js：设计 token 全部写在 `src/app/globals.css`
 * 的 `@theme` 里，由这个插件编译。依赖已存在于 devDependencies，本期不新增。
 */
const config = {
  plugins: {
    '@tailwindcss/postcss': {},
  },
};

export default config;
