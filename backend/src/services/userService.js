import { query } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';

/** The only shape of a user that ever leaves the server. It never includes password_hash. */
export const toPublicUser = (row) => ({
  id: row.id,
  fullName: row.full_name,
  username: row.username,
  email: row.email,
  phone: row.phone,
  role: row.role,

});

const PUBLIC_COLUMNS = `u.user_id AS id,u.name AS full_name,u.username,u.email,u.phone,upper(r.role_name) AS role`;

export async function getUserInterests(userId) {
  const [categories, interests] = await Promise.all([
    query(`SELECT category_id AS id, category_name AS name
      FROM "LibTrack".category ORDER BY lower(category_name), category_id`),
    query(`SELECT category_id FROM "LibTrack".user_interest WHERE user_id = $1 ORDER BY category_id`, [userId]),
  ]);
  return {
    categories: categories.rows,
    selectedCategoryIds: interests.rows.map((row) => row.category_id),
  };
}

export async function replaceUserInterests(userId, categoryIds, runner = query) {
  if (categoryIds.length > 0) {
    const { rows } = await runner(
      `SELECT category_id FROM "LibTrack".category WHERE category_id = ANY($1::varchar[])`,
      [categoryIds]
    );
    if (rows.length !== categoryIds.length) {
      throw new HttpError(400, 'One or more selected interests are no longer available.', {
        code: 'INVALID_INTERESTS',
        fieldErrors: { _form: 'Reload the category list and try again.' },
      });
    }
  }

  await runner(`DELETE FROM "LibTrack".user_interest WHERE user_id = $1`, [userId]);
  if (categoryIds.length > 0) {
    await runner(
      `INSERT INTO "LibTrack".user_interest (user_id, category_id)
       SELECT $1, selected.category_id FROM unnest($2::varchar[]) AS selected(category_id)`,
      [userId, categoryIds]
    );
  }
  return categoryIds;
}

// Translate PostgreSQL unique violations into friendly field errors.
function rethrowUniqueViolation(err) {
  if (err?.code === '23505') {
    if (err.constraint === 'users_username_lower_uq') {
      const message = 'This username is already taken.';
      throw new HttpError(409,message,{code:'DUPLICATE',fieldErrors:{username:message}});
    }
    if (['users_email_lower_uq','libtrack_user_email_key'].includes(err.constraint)) {
      throw new HttpError(409, 'An account with this email already exists.', {
        code: 'DUPLICATE',
        fieldErrors: { email: 'An account with this email already exists.' },
      });
    }
  }
  throw err;
}

/** Looks a user up by username OR email (case-insensitive). Includes the hash: internal use only. */
export async function findForLogin(identifier, runner = query) {
  const needle = identifier.trim().toLowerCase();
  const { rows } = await runner(
    `SELECT u.user_id AS id, u.password AS password_hash
       FROM "LibTrack".libtrack_user u
      WHERE lower(u.username) = $1 OR lower(u.email) = $1
      LIMIT 1`,
    [needle]
  );
  return rows[0] ?? null;
}

export async function getPublicUserById(userId, runner = query) {
  const { rows } = await runner(
    `SELECT ${PUBLIC_COLUMNS} FROM "LibTrack".libtrack_user u JOIN "LibTrack".role r ON r.role_id = u.role_id WHERE u.user_id = $1`,
    [userId]
  );
  return rows[0] ? toPublicUser(rows[0]) : null;
}

export async function findSignupConflicts({username,email}) {
  const {rows:[taken]} = await query(`
    SELECT EXISTS(SELECT 1 FROM "LibTrack".libtrack_user WHERE lower(username)=lower($1)) AS username,
           EXISTS(SELECT 1 FROM "LibTrack".libtrack_user WHERE lower(email)=lower($2)) AS email`,
    [username,email]);
  const errors = {};
  if (taken.username) errors.username = 'This username is already taken.';
  if (taken.email) errors.email = 'An account with this email already exists.';
  return errors;
}

export async function createUser({fullName,email,phone,passwordHash,username}) {
  try {
    const {rows}=await query(`INSERT INTO "LibTrack".libtrack_user(name,email,phone,password,role_id,joining_year,username)
      VALUES ($1,$2,$3,$4,(SELECT role_id FROM "LibTrack".role WHERE role_name='Student'),extract(year from current_date),$5)
      RETURNING user_id`,[fullName,email,phone,passwordHash,username]);
    return getPublicUserById(rows[0].user_id);
  } catch(err) { rethrowUniqueViolation(err); }
}

/** Updates only full name, email and phone. The username is permanent and is never touched here. */
export async function updateProfile(userId, { fullName, email, phone }, runner = query) {
  try {
    await runner(
      `UPDATE "LibTrack".libtrack_user
          SET name = COALESCE($2, name),
              email     = COALESCE($3, email),
              phone     = COALESCE($4, phone)
        WHERE user_id = $1`,
      [userId, fullName ?? null, email ?? null, phone ?? null]
    );
  } catch (err) {
    rethrowUniqueViolation(err);
  }
  return getPublicUserById(userId, runner);
}
