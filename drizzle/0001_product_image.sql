-- 0001_product_image.sql
--
-- 商品主图列（D-20：演示数据改用参考品牌真实商品，图片直连 CDN）。
-- SQLite 的 ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS，所以由
-- src/db/client.ts 按编号顺序执行迁移，并容忍「duplicate column name」：
-- 全新库由 0000_init.sql 建表时已带 image_url，本文件会被安全跳过；
-- 已有本地 dev.db / Turso 库则在这里补列。
ALTER TABLE products ADD COLUMN image_url TEXT;
