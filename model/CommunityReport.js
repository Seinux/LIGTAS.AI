
const pool = require('../config/database');

class CommunityReport {

    // ==========================================
    // CREATE COMMUNITY REPORT
    // ==========================================

    static async create(report) {
        const query = `
            INSERT INTO community_reports (
                user_id,
                location_id,
                report_type,
                title,
                description,
                severity,
                latitude,
                longitude,
                address,
                barangay,
                city,
                status,
                observed_at
            )
            VALUES (
                $1, $2, $3, $4, $5,
                $6, $7, $8, $9, $10, $11, 'pending',
                COALESCE($12, NOW())
            )
            RETURNING
                id,
                user_id,
                location_id,
                report_type,
                title,
                description,
                severity,
                latitude,
                longitude,
                address,
                barangay,
                city,
                status,
                observed_at,
                created_at
        `;

        const values = [
            report.user_id,
            report.location_id || null,
            report.report_type,
            report.title,
            report.description,
            report.severity,
            report.latitude,
            report.longitude,
            report.address,
            report.barangay || null,
            report.city || null,
            report.observed_at || null
        ];

        const result = await pool.query(query, values);

        return result.rows[0];
    }


    // ==========================================
    // FIND NEARBY VERIFIED REPORTS
    // ==========================================

    
    static async findNearby(latitude, longitude, radiusKm = 5) {
        const query = `
            SELECT *
            FROM (
                SELECT
                    id,
                    user_id,
                    location_id,
                    report_type,
                    title,
                    description,
                    severity,
                    latitude,
                    longitude,
                    address,
                    status,
                    observed_at,
                    created_at,
                    (
                        6371 * ACOS(
                            LEAST(1, GREATEST(-1,
                                COS(RADIANS($1))
                                * COS(RADIANS(latitude))
                                * COS(RADIANS(longitude) - RADIANS($2))
                                + SIN(RADIANS($1))
                                * SIN(RADIANS(latitude))
                            ))
                        )
                    ) AS distance_km
                FROM community_reports
                WHERE status = 'verified'
                AND created_at >= NOW() - INTERVAL '24 hours'
                AND latitude IS NOT NULL
                AND longitude IS NOT NULL
            ) AS nearby_reports
            WHERE distance_km <= $3
            ORDER BY distance_km ASC;
        `;

        const result = await pool.query(query, [
            latitude,
            longitude,
            radiusKm
        ]);

        return result.rows;
    }

    static async findVerifiedWithinBounds(bounds) {
        const query = `
            SELECT
                severity,
                latitude,
                longitude
            FROM community_reports
            WHERE status = 'verified'
            AND created_at >= NOW() - INTERVAL '24 hours'
            AND latitude BETWEEN $1 AND $2
            AND longitude BETWEEN $3 AND $4
        `;

        const result = await pool.query(query, [
            bounds.minLatitude,
            bounds.maxLatitude,
            bounds.minLongitude,
            bounds.maxLongitude
        ]);

        return result.rows;
    }

    static async findPending(limit, offset, adminUserId, radiusKm = 5) {
        const adminAreaFilter = `
            (
                report.barangay IS NOT NULL
                AND report.city IS NOT NULL
                AND admin_location.barangay IS NOT NULL
                AND admin_location.city IS NOT NULL
                AND LOWER(BTRIM(report.barangay)) = LOWER(BTRIM(admin_location.barangay))
                AND LOWER(BTRIM(report.city)) = LOWER(BTRIM(admin_location.city))
            )
            OR (
                (report.barangay IS NULL OR report.city IS NULL)
                AND 6371 * ACOS(
                    LEAST(1, GREATEST(-1,
                        COS(RADIANS(admin_location.latitude))
                        * COS(RADIANS(report.latitude))
                        * COS(RADIANS(report.longitude) - RADIANS(admin_location.longitude))
                        + SIN(RADIANS(admin_location.latitude))
                        * SIN(RADIANS(report.latitude))
                    ))
                ) <= $4
            )
        `;

        const [reportsResult, countResult] = await Promise.all([
            pool.query(`
            WITH admin_location AS (
                SELECT barangay, city, latitude, longitude
                FROM user_location_preferences
                WHERE user_id = $3
            )
            SELECT
                report.id,
                report.user_id,
                report.report_type,
                report.title,
                report.description,
                report.severity,
                report.latitude,
                report.longitude,
                report.address,
                report.barangay,
                report.city,
                report.observed_at,
                report.created_at,
                users.username AS reporter_username
            FROM community_reports AS report
            JOIN users ON users.id = report.user_id
            CROSS JOIN admin_location
            WHERE report.status = 'pending'
            AND (${adminAreaFilter})
            ORDER BY
                CASE report.severity
                    WHEN 'critical' THEN 0
                    WHEN 'high' THEN 1
                    WHEN 'moderate' THEN 2
                    ELSE 3
                END,
                report.created_at ASC
            LIMIT $1 OFFSET $2
            `, [limit, offset, adminUserId, radiusKm]),
            pool.query(
                `WITH admin_location AS (
                    SELECT barangay, city, latitude, longitude
                    FROM user_location_preferences
                    WHERE user_id = $1
                )
                SELECT COUNT(*) AS total
                FROM community_reports AS report
                CROSS JOIN admin_location
                WHERE report.status = 'pending'
                AND (${adminAreaFilter.replace(/\$4/g, '$2')})`,
                [adminUserId, radiusKm]
            )
        ]);

        return {
            reports: reportsResult.rows,
            total: Number(countResult.rows[0].total)
        };
    }

    static async findByUserId(userId) {
        const query = `
            SELECT
                report.id,
                report.report_type,
                report.title,
                report.description,
                report.severity,
                report.latitude,
                report.longitude,
                report.address,
                report.status,
                report.observed_at,
                report.created_at,
                review.reason AS review_reason,
                review.created_at AS reviewed_at
            FROM community_reports AS report
            LEFT JOIN LATERAL (
                SELECT reason, created_at
                FROM community_report_reviews
                WHERE report_id = report.id
                ORDER BY created_at DESC
                LIMIT 1
            ) AS review ON TRUE
            WHERE report.user_id = $1
            ORDER BY report.created_at DESC
            LIMIT 50
        `;

        const result = await pool.query(query, [userId]);
        return result.rows;
    }

    static async reviewPending(
        reportId,
        reviewerId,
        decision,
        reason,
        radiusKm = 5
    ) {
        const client = await pool.connect();

        try {
            await client.query('BEGIN');

            const reportResult = await client.query(
                `UPDATE community_reports AS report
                 SET status = $2
                 WHERE id = $1
                 AND status = 'pending'
                 AND EXISTS (
                    SELECT 1
                    FROM user_location_preferences AS admin_location
                    WHERE admin_location.user_id = $3
                    AND (
                        (
                            report.barangay IS NOT NULL
                            AND report.city IS NOT NULL
                            AND admin_location.barangay IS NOT NULL
                            AND admin_location.city IS NOT NULL
                            AND LOWER(BTRIM(report.barangay)) = LOWER(BTRIM(admin_location.barangay))
                            AND LOWER(BTRIM(report.city)) = LOWER(BTRIM(admin_location.city))
                        )
                        OR (
                            (report.barangay IS NULL OR report.city IS NULL)
                            AND 6371 * ACOS(
                                LEAST(1, GREATEST(-1,
                                    COS(RADIANS(admin_location.latitude))
                                    * COS(RADIANS(report.latitude))
                                    * COS(RADIANS(report.longitude) - RADIANS(admin_location.longitude))
                                    + SIN(RADIANS(admin_location.latitude))
                                    * SIN(RADIANS(report.latitude))
                                ))
                            ) <= $4
                        )
                    )
                 )
                 RETURNING id, status`,
                [reportId, decision, reviewerId, radiusKm]
            );

            if (!reportResult.rowCount) {
                await client.query('COMMIT');
                return null;
            }

            await client.query(
                `INSERT INTO community_report_reviews (
                    report_id,
                    reviewer_id,
                    decision,
                    reason
                )
                VALUES ($1, $2, $3, $4)`,
                [reportId, reviewerId, decision, reason]
            );

            await client.query('COMMIT');
            return reportResult.rows[0];
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }


    // ==========================================
    // FIND REPORT BY ID
    // ==========================================

    static async findById(id) {
        const query = `
            SELECT *
            FROM community_reports
            WHERE id = $1
            LIMIT 1
        `;

        const result = await pool.query(query, [id]);

        return result.rows[0] || null;
    }

}

module.exports = CommunityReport;
