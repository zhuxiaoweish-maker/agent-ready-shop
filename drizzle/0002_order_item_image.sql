-- 0002_order_item_image.sql
--
-- 订单行商品图快照（D-21：收据上的图必须是成交那一刻的，目录改图不影响凭证）。
-- SQLite 的 ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS，所以由
-- src/db/client.ts 按编号顺序执行迁移，并容忍「duplicate column name」：
-- 全新库由 0000_init.sql 建表时已带 image_snapshot，本文件会被安全跳过；
-- 已有本地 dev.db / Turso 库则在这里补列。历史订单该列为 NULL，收据显示占位块。
ALTER TABLE order_items ADD COLUMN image_snapshot TEXT;
