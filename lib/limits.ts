/** Máximo de unidades de un mismo producto por pedido, sumando colores y tallas. Vale para todos, también para administración. La base de datos aplica el mismo en "limit_product_units". */
export const productLimit = 24;
/** Desde cuántas unidades un color o talla tiene poca existencia. La base de datos usa el mismo en "stock_watch". */
export const lowStockLimit = 5;
