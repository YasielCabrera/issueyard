import { sql, type QueryExecutorProvider } from "kysely";

/** The column names of each table in the database, by table name. */
export async function columnsByTable(
  db: QueryExecutorProvider,
): Promise<Map<string, string[]>> {
  const { rows } = await sql<{ table_name: string; column_name: string }>`
    select table_name, column_name from information_schema.columns
    where table_schema not in ('pg_catalog', 'information_schema')`.execute(db);
  const tables = new Map<string, string[]>();
  for (const row of rows)
    tables.set(row.table_name, [
      ...(tables.get(row.table_name) ?? []),
      row.column_name,
    ]);
  return tables;
}
