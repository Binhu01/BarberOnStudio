import { createTestDatabase } from './check-database.mjs';
import { readFile, writeFile } from 'node:fs/promises';

/** Generate against the reconciled migrations, never against a remote database. */
export async function generateDatabaseTypes() {
  const db = await createTestDatabase();
  try {
    const { rows: types } = await db.query('SELECT oid,typname,typtype,typelem,typrelid,typbasetype FROM pg_type');
    const { rows: relations } = await db.query("SELECT c.oid,c.relname,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m') ORDER BY c.relname");
    const { rows: columns } = await db.query("SELECT a.attrelid,a.attname,a.atttypid,a.attnotnull,a.atthasdef,a.attgenerated,a.attidentity FROM pg_attribute a WHERE a.attnum>0 AND NOT a.attisdropped ORDER BY a.attrelid,a.attnum");
    const { rows: checks } = await db.query("SELECT conrelid,conkey,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE contype='c' AND array_length(conkey,1)=1");
    const { rows: keys } = await db.query("SELECT conname,conrelid,confrelid,conkey,confkey FROM pg_constraint WHERE contype='f'");
    const { rows: indexes } = await db.query('SELECT indrelid,indkey::smallint[] AS columns FROM pg_index WHERE indisunique');
    const { rows: attributes } = await db.query('SELECT attrelid,attnum,attname FROM pg_attribute WHERE attnum>0 AND NOT attisdropped');
    const { rows: functions } = await db.query("SELECT p.oid,p.proname,p.proargnames,p.proargmodes,p.proargtypes::oid[] AS inputtypes,p.proallargtypes,p.pronargdefaults,p.prorettype,p.proretset FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' ORDER BY p.proname,p.oid");
    const { rows: enums } = await db.query('SELECT t.oid,t.typname,e.enumlabel FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid ORDER BY t.typname,e.enumsortorder');
    const typeMap = new Map(types.map(type => [type.oid, type]));
    const relationMap = new Map(relations.map(relation => [relation.oid, relation]));
    const attribute = (table, number) => attributes.find(row => row.attrelid === table && row.attnum === number)?.attname;
    const quote = value => JSON.stringify(value);
    function tsType(oid) {
      const type = typeMap.get(oid);
      if (!type) return 'unknown';
      if (type.typbasetype) return tsType(type.typbasetype);
      if (type.typelem) return `(${tsType(type.typelem)})[]`;
      if (type.typtype === 'e') return enums.filter(row => row.oid === oid).map(row => quote(row.enumlabel)).join(' | ');
      const relation = relationMap.get(type.typrelid);
      if (relation) return `Database["public"]["${['v','m'].includes(relation.relkind) ? 'Views' : 'Tables'}"][${quote(relation.relname)}]["Row"]`;
      if (['int2','int4','int8','float4','float8','numeric','oid','money'].includes(type.typname)) return 'number';
      if (type.typname === 'bool') return 'boolean';
      if (['json','jsonb'].includes(type.typname)) return 'Json';
      if (type.typname === 'void') return 'undefined';
      if (['text','varchar','bpchar','uuid','name','date','timestamp','timestamptz','time','timetz','interval','bytea','inet','cidr','tsvector','tsquery','char','regclass','regtype'].includes(type.typname)) return 'string';
      return 'unknown';
    }
    function columnType(relation, column) {
      const check = checks.find(row => row.conrelid === relation.oid && attribute(relation.oid, row.conkey[0]) === column.attname && /ANY\s*\(ARRAY\[/.test(row.definition));
      const choices = check && [...check.definition.matchAll(/'((?:''|[^'])*)'::(?:text|character varying)/g)].map(match => quote(match[1].replaceAll("''", "'")));
      return (choices?.length ? [...new Set(choices)].join(' | ') : tsType(column.atttypid)) + (column.attnotnull ? '' : ' | null');
    }
    function shape(relation, mode) {
      return columns.filter(column => column.attrelid === relation.oid).map(column => {
        const generated = !!column.attgenerated || column.attidentity === 'a';
        const optional = mode === 'Update' || (mode === 'Insert' && (!column.attnotnull || column.atthasdef || generated));
        const type = mode !== 'Row' && generated ? 'never' : columnType(relation, column);
        return `        ${quote(column.attname)}${optional ? '?' : ''}: ${type};`;
      }).join('\n');
    }
    function relationships(relation) {
      return keys.filter(key => key.conrelid === relation.oid && relationMap.has(key.confrelid)).map(key => {
        const unique = indexes.some(index => index.indrelid === relation.oid && [...index.columns].sort().join(',') === [...key.conkey].sort().join(','));
        return `        { foreignKeyName: ${quote(key.conname)}; columns: ${JSON.stringify(key.conkey.map(number => attribute(relation.oid, number)))}; isOneToOne: ${unique}; referencedRelation: ${quote(relationMap.get(key.confrelid).relname)}; referencedColumns: ${JSON.stringify(key.confkey.map(number => attribute(key.confrelid, number)))} }`;
      }).join(',\n');
    }
    function relationType(relation) {
      const view = ['v','m'].includes(relation.relkind);
      return `    ${quote(relation.relname)}: {\n      Row: {\n${shape(relation, 'Row')}\n      };\n${view ? '' : `      Insert: {\n${shape(relation, 'Insert')}\n      };\n      Update: {\n${shape(relation, 'Update')}\n      };\n`}      Relationships: [\n${relationships(relation)}\n      ];\n    };`;
    }
    const grouped = new Map();
    for (const fn of functions) {
      const all = fn.proallargtypes ?? fn.inputtypes;
      const inputs = [], outputs = [];
      for (let i = 0; i < all.length; i++) {
        const mode = fn.proargmodes?.[i] ?? 'i';
        const field = { name: fn.proargnames?.[i] || `arg${i + 1}`, type: tsType(all[i]) };
        if (['i','b','v'].includes(mode)) inputs.push(field);
        if (['o','b','t'].includes(mode)) outputs.push(field);
      }
      const args = inputs.length ? `{ ${inputs.map((field, i) => `${quote(field.name)}${i >= inputs.length - fn.pronargdefaults ? '?' : ''}: ${field.type} | null`).join('; ')} }` : 'Record<PropertyKey, never>';
      const result = outputs.length ? `{ ${outputs.map(field => `${quote(field.name)}: ${field.type}`).join('; ')} }` : tsType(fn.prorettype);
      const signature = `{ Args: ${args}; Returns: ${fn.proretset ? `(${result})[]` : result} }`;
      grouped.set(fn.proname, [...(grouped.get(fn.proname) ?? []), signature]);
    }
    const source = `// Generated by npm run db:types from isolated local migrations. Do not edit.\nexport type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];\nexport type Database = { public: {\n  Tables: {\n${relations.filter(row => !['v','m'].includes(row.relkind)).map(relationType).join('\n')}\n  };\n  Views: {\n${relations.filter(row => ['v','m'].includes(row.relkind)).map(relationType).join('\n')}\n  };\n  Functions: {\n${[...grouped].map(([name, variants]) => `    ${quote(name)}: ${variants.join(' | ')};`).join('\n')}\n  };\n  Enums: { ${[...new Set(enums.map(row => row.typname))].map(name => `${quote(name)}: ${enums.filter(row => row.typname === name).map(row => quote(row.enumlabel)).join(' | ')}`).join('; ')} };\n  CompositeTypes: Record<never, never>;\n} };\n`;
    return { source: source.replace("Enums: {  };", "Enums: Record<never, never>;"), tables: relations.filter(row => !['v','m'].includes(row.relkind)).length, views: relations.filter(row => ['v','m'].includes(row.relkind)).length, functions: grouped.size };
  } finally { await db.close(); }
}
const result = await generateDatabaseTypes();
const target = new URL('../src/types/database.generated.ts', import.meta.url);
if (process.argv.includes('--check')) {
  if (await readFile(target, 'utf8') !== result.source) throw new Error('Os tipos do banco estão desatualizados. Execute npm run db:types.');
} else await writeFile(target, result.source);
console.log(JSON.stringify({ tables: result.tables, views: result.views, functions: result.functions }));
