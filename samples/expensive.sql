-- Sample: every query below should flag something.
-- SELECT * FROM this_comment_must_not_flag;

SELECT * FROM analytics.fact_events;

SELECT DISTINCT user_id, event_name
FROM analytics.events
ORDER BY user_id;

SELECT u.id, o.total
FROM users u
CROSS JOIN orders o;

SELECT id, email
FROM users
WHERE LOWER(email) = 'a@example.com'
  AND DATE(created_at) = DATE '2026-01-01';

SELECT id FROM users WHERE name LIKE '%smith';

SELECT id FROM users
WHERE id NOT IN (SELECT user_id FROM churned_users);

SELECT a.id
FROM orders a
JOIN customers c
WHERE a.total > 100;

SELECT (SELECT COUNT(*) FROM orders) AS a,
       (SELECT COUNT(*) FROM orders) AS b,
       (SELECT COUNT(*) FROM orders) AS c
FROM orders;
