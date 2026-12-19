import { pool } from '../src/db/pool.js';
import { hashPassword, verifyPassword } from '../src/services/passwordService.js';

try {
  const { rows } = await pool.query('SELECT user_id,password FROM "LibTrack".libtrack_user');
  let count = 0;
  for (const row of rows) {
    if (/^\$2[aby]\$\d\d\$.{53}$/.test(row.password)) continue;
    if (Buffer.byteLength(row.password) > 72) throw new Error('Password exceeds bcrypt limit');
    const hash = await hashPassword(row.password);
    if (!await verifyPassword(row.password, hash)) throw new Error('Hash verification failed');
    const result = await pool.query(
      'UPDATE "LibTrack".libtrack_user SET password=$1 WHERE user_id=$2 AND password=$3',
      [hash, row.user_id, row.password]);
    count += result.rowCount;
  }
  console.log('Passwords upgraded:', count);
} finally {
  await pool.end();
}
