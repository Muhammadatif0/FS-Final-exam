-- Run against a disposable migrated database.
INSERT INTO dive(id,state,version) SELECT 'd'||g,'{}',100 FROM generate_series(1,2000) g;
INSERT INTO decision(dive,version,actor,key,command,snapshot,"at")
 SELECT 'd'||g,v,'pilot','k'||v,'{}',repeat('x',200),'2026' FROM generate_series(1,2000) g, generate_series(1,100) v;
ANALYZE;
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM decision WHERE dive='d777' ORDER BY version;
BEGIN; SET LOCAL enable_indexscan=off; SET LOCAL enable_bitmapscan=off;
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM decision WHERE dive='d777' ORDER BY version; ROLLBACK;
EXPLAIN (ANALYZE, BUFFERS) INSERT INTO decision(dive,version,actor,key,command,snapshot,"at") VALUES('d1',101,'pilot','new','{}','{}','2026');
SELECT pg_size_pretty(pg_relation_size('decision')) table_size, pg_size_pretty(pg_indexes_size('decision')) index_size;
