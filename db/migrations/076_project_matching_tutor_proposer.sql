-- 076_project_matching_tutor_proposer.sql
-- 1) Il coordinamento può proporre un nuovo tutor a qualunque progetto
--    (tipo richiesta 'coordinator_tutor', a cui risponde il docente).
-- 2) Lo studente che propone un progetto compare nel matching come
--    candidatura accettata: backfill per i progetti già proposti.

ALTER TABLE project_tutor_requests
  DROP CONSTRAINT IF EXISTS project_tutor_requests_request_type_check;

ALTER TABLE project_tutor_requests
  ADD CONSTRAINT project_tutor_requests_request_type_check
  CHECK (request_type IN ('student_tutor', 'teacher_tutor', 'coordinator_tutor'));

INSERT INTO network_opportunity_applications (opportunity_id, user_id, message, status)
SELECT o.id, o.created_by_user_id, 'Proponente del progetto', 'accepted'
  FROM network_opportunities o
  JOIN users u ON u.id = o.created_by_user_id
 WHERE u.role = 'student'
ON CONFLICT (opportunity_id, user_id) DO NOTHING;
