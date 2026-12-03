const pool = require('../config/database');

const createOrReplace = async (userId, tokenHash) => {
    const result = await pool.query(
        `INSERT INTO password_reset_tokens (
             user_id,
             token_hash,
             expires_at,
             requested_at
         )
         VALUES ($1, $2, NOW() + INTERVAL '30 minutes', NOW())
         ON CONFLICT (user_id)
         DO UPDATE SET
             token_hash = EXCLUDED.token_hash,
             expires_at = EXCLUDED.expires_at,
             requested_at = NOW()
         WHERE password_reset_tokens.requested_at
             <= NOW() - INTERVAL '60 seconds'
         RETURNING user_id`,
        [userId, tokenHash]
    );

    return result.rows[0] || null;
};

const resetPassword = async (tokenHash, passwordHash) => {
    const client = await pool.connect();
    let transactionStarted = false;

    try {
        await client.query('BEGIN');
        transactionStarted = true;

        const result = await client.query(
            `SELECT user_id
             FROM password_reset_tokens
             WHERE token_hash = $1
               AND expires_at > NOW()
             FOR UPDATE`,
            [tokenHash]
        );
        const resetRequest = result.rows[0];

        if (!resetRequest) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return false;
        }

        const updateResult = await client.query(
            `UPDATE users
             SET password = $2,
                 updated_at = NOW()
             WHERE id = $1`,
            [resetRequest.user_id, passwordHash]
        );

        if (updateResult.rowCount !== 1) {
            throw new Error('Password reset user no longer exists.');
        }

        await client.query(
            'DELETE FROM password_reset_tokens WHERE user_id = $1',
            [resetRequest.user_id]
        );

        await client.query('COMMIT');
        transactionStarted = false;
        return true;
    } catch (error) {
        if (transactionStarted) {
            await client.query('ROLLBACK');
        }

        throw error;
    } finally {
        client.release();
    }
};

module.exports = {
    createOrReplace,
    resetPassword
};
