-- Read-only catalog fingerprint. No student data, credentials, routine bodies,
-- or policy expressions are returned. Run in the production and disposable DBs
-- with the same PostgreSQL major version and search_path.
WITH app_relations AS (
  SELECT c.*, n.nspname AS schema_name
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','S','f')
),
app_routines AS (
  SELECT p.*, n.nspname AS schema_name
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind IN ('f','p','w')
),
objects AS (
  SELECT 'relations' AS category,
         jsonb_build_array(r.schema_name, r.relname) AS object_key,
         jsonb_build_array(r.relkind, r.relpersistence,
           r.relrowsecurity, r.relforcerowsecurity, pg_get_userbyid(r.relowner),
           CASE WHEN r.relkind IN ('v','m') THEN pg_get_viewdef(r.oid, false) END) AS definition
  FROM app_relations r
  UNION ALL
  SELECT 'columns', jsonb_build_array(r.schema_name, r.relname, a.attnum),
         jsonb_build_array(a.attname, format_type(a.atttypid, a.atttypmod),
           a.attnotnull, a.attidentity, a.attgenerated,
           pg_get_expr(d.adbin, d.adrelid, false),
           CASE WHEN a.attcollation <> 0 THEN a.attcollation::regcollation::text END)
  FROM app_relations r JOIN pg_catalog.pg_attribute a ON a.attrelid=r.oid
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=r.oid AND d.adnum=a.attnum
  WHERE a.attnum > 0 AND NOT a.attisdropped
  UNION ALL
  SELECT 'constraints', jsonb_build_array(r.schema_name, r.relname, c.conname),
         jsonb_build_array(pg_get_constraintdef(c.oid,false), c.convalidated,
           c.condeferrable, c.condeferred)
  FROM app_relations r JOIN pg_catalog.pg_constraint c ON c.conrelid=r.oid
  UNION ALL
  SELECT 'indexes', jsonb_build_array(r.schema_name, r.relname, i.relname),
         jsonb_build_array(pg_get_indexdef(x.indexrelid), x.indisvalid, x.indisready)
  FROM app_relations r JOIN pg_catalog.pg_index x ON x.indrelid=r.oid
  JOIN pg_catalog.pg_class i ON i.oid=x.indexrelid
  UNION ALL
  SELECT 'sequences', jsonb_build_array(r.schema_name,r.relname),
         jsonb_build_array(s.seqtypid::regtype::text,s.seqstart,s.seqincrement,
           s.seqmax,s.seqmin,s.seqcache,s.seqcycle)
  FROM app_relations r JOIN pg_catalog.pg_sequence s ON s.seqrelid=r.oid
  UNION ALL
  SELECT 'routines', jsonb_build_array(p.schema_name,p.proname,pg_get_function_identity_arguments(p.oid)),
         jsonb_build_array(pg_get_functiondef(p.oid),pg_get_userbyid(p.proowner))
  FROM app_routines p
  UNION ALL
  SELECT 'policies', jsonb_build_array(n.nspname,c.relname,p.polname),
         jsonb_build_array(p.polcmd,p.polpermissive,
           (SELECT jsonb_agg(CASE WHEN role_oid=0 THEN 'PUBLIC' ELSE pg_get_userbyid(role_oid) END ORDER BY CASE WHEN role_oid=0 THEN 'PUBLIC' ELSE pg_get_userbyid(role_oid) END) FROM unnest(p.polroles) AS roles(role_oid)),
           pg_get_expr(p.polqual,p.polrelid,false),pg_get_expr(p.polwithcheck,p.polrelid,false))
  FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid=p.polrelid
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname IN ('public','auth','storage')
  UNION ALL
  SELECT 'triggers', jsonb_build_array(n.nspname,c.relname,t.tgname),
         jsonb_build_array(pg_get_triggerdef(t.oid,false),t.tgenabled)
  FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
  JOIN pg_catalog.pg_namespace pn ON pn.oid=p.pronamespace
  WHERE NOT t.tgisinternal AND (n.nspname='public' OR (n.nspname IN ('auth','storage') AND pn.nspname='public'))
  UNION ALL
  SELECT 'relation_grants', jsonb_build_array(r.schema_name,r.relname,
           pg_get_userbyid(a.grantor),CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type),
         jsonb_build_array(a.is_grantable)
  FROM app_relations r CROSS JOIN LATERAL aclexplode(coalesce(r.relacl,acldefault(CASE WHEN r.relkind='S' THEN 's'::"char" ELSE 'r'::"char" END,r.relowner))) a
  UNION ALL
  SELECT 'column_grants', jsonb_build_array(r.schema_name,r.relname,c.attname,
           pg_get_userbyid(a.grantor),CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type),
         jsonb_build_array(a.is_grantable)
  FROM app_relations r JOIN pg_catalog.pg_attribute c ON c.attrelid=r.oid
    CROSS JOIN LATERAL aclexplode(c.attacl) a
  WHERE c.attnum>0 AND NOT c.attisdropped
  UNION ALL
  SELECT 'routine_grants', jsonb_build_array(p.schema_name,p.proname,pg_get_function_identity_arguments(p.oid),
           pg_get_userbyid(a.grantor),CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type),
         jsonb_build_array(a.is_grantable)
  FROM app_routines p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  UNION ALL
  SELECT 'public_schema_grants', jsonb_build_array(n.nspname,pg_get_userbyid(a.grantor),
           CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type),
         jsonb_build_array(a.is_grantable,pg_get_userbyid(n.nspowner))
  FROM pg_catalog.pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
  WHERE n.nspname='public'
  UNION ALL
  SELECT 'extensions', jsonb_build_array(e.extname),jsonb_build_array(e.extversion,n.nspname)
  FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid=e.extnamespace
),
categories(category) AS (
  VALUES ('relations'),('columns'),('constraints'),('indexes'),('sequences'),
         ('routines'),('policies'),('triggers'),('relation_grants'),('column_grants'),
         ('routine_grants'),('public_schema_grants'),('extensions')
),
summaries AS (
 SELECT c.category,count(o.category)::integer AS object_count,
        md5(coalesce(string_agg(md5(jsonb_build_array(o.object_key,o.definition)::text),''
          ORDER BY o.object_key::text COLLATE "C",o.definition::text COLLATE "C"),'')) AS digest
 FROM categories c LEFT JOIN objects o ON o.category=c.category GROUP BY c.category
)
SELECT category,object_count,digest FROM summaries ORDER BY category;
