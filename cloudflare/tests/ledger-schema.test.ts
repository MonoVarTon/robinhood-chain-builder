import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const sql = (name: string) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const migrations = readdirSync(new URL('../migrations/', import.meta.url))
  .filter(name => name.endsWith('.sql')).sort();

function create(db: DatabaseSync, id: string, asset: string, scan = 'fixture') {
  db.prepare(`INSERT INTO invoices
    (invoice_id,scan_id,report_hash,idempotency_key_hash,access_token_hash,product,chain_id,asset,
     recipient,amount_wei,quoted_usd_cents,created_at,expires_at,status,fulfillment_status,updated_at)
    VALUES (?,?,'hash',?,?,'test',4663,?,'fixture','1',2900,'2026-01-01','2026-01-02',
      'created','awaiting_payment','2026-01-01')`).run(id,scan,'key-'+id,'secret-'+id,asset);
}

for (const kind of ['empty', 'pre-v2', 'upgraded'] as const) {
  test('D1 invoice migration from ' + kind, () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec('PRAGMA foreign_keys=ON');
      if (kind === 'empty') {
        db.exec(sql('payment-schema.sql'));
      } else {
        db.exec(sql('tests/fixtures/legacy-invoices.sql'));
        db.exec(sql('payment-schema-migration-v2.sql'));
      }
      db.exec("INSERT INTO reports VALUES ('fixture','hash','testnet','fixture','1','{}','text','2026-01-01')");
      if (kind === 'upgraded') {
        for (const name of migrations.slice(0,3)) db.exec(sql('migrations/'+name));
        db.exec("UPDATE invoices SET scan_id='fixture',report_hash='hash',token_contract='historic'");
      }
      const before = db.prepare('SELECT * FROM invoices ORDER BY invoice_id').all();
      for (const name of migrations.slice(kind === 'upgraded' ? 3 : 0)) {
        db.exec(sql('migrations/' + name));
      }
      const after = db.prepare('SELECT * FROM invoices ORDER BY invoice_id').all();
      assert.equal(after.length, before.length);
      before.forEach((row,i) => {
        for (const key of Object.keys(row)) assert.equal(after[i][key],row[key],key);
        assert.equal(after[i].benefit_type,'none');
      });
      assert.equal(db.prepare("SELECT count(*) AS n FROM pragma_table_info('invoices')").get()?.n,26);
      const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY name").all();
      assert.deepEqual(indexes.map(row => row.name),[
        'commercial_grants','commercial_history','commercial_support_status','commercial_trial','commercial_wallet',
        'holder_benefit_usage_wallet_idx','holder_challenges_expiry_idx','holder_proofs_expiry_idx',
        'idx_scan_ledger_created_at','invoices_fulfillment_status_idx','invoices_scan_id_idx',
        'invoices_status_idx','invoices_token_contract_idx','invoices_tx_hash_idx','watch_due','watch_invoice','watch_until'
      ]);
      assert.equal(db.prepare("UPDATE invoices SET status='expired'").run().changes,before.length);
      for (const asset of ['ETH','USDG']) create(db,asset,asset);
      for (const asset of ['USDC','USDT','BTC','eth','']) {
        assert.throws(() => create(db,'bad-'+asset,asset), /Unsupported invoice asset/);
      }
      assert.throws(() => db.exec("UPDATE invoices SET asset='USDG' WHERE invoice_id='ETH'"), /immutable/);
      if (before.length) {
        assert.throws(() => db.exec("UPDATE invoices SET asset='ETH' WHERE invoice_id='old-1'"), /immutable/);
        assert.equal(db.prepare("SELECT count(*) AS n FROM invoices WHERE asset IN ('USDC','USDT') AND status='expired'").get()?.n,2);
      }
      assert.throws(() => create(db,'no-report','ETH','missing'), /FOREIGN KEY/);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
      assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok');
    } finally {
      db.close();
    }
  });
}
