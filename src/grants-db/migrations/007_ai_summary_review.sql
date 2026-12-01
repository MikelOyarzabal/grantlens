-- Task 3.1: AI summaries whose amounts or dates are not in the grant's text are not shown.
-- ai_summary_status: 'ok' (saved in ai_summary) or 'needs_review' (ai_summary stays NULL);
-- NULL while no summary has been tried. ai_summary_review keeps the rejected summary and why,
-- for a person to look at. A grant in 'needs_review' is not summarised again automatically.
ALTER TABLE grants
  ADD COLUMN ai_summary_status TEXT CHECK (ai_summary_status IN ('ok', 'needs_review')),
  ADD COLUMN ai_summary_review TEXT;

UPDATE grants SET ai_summary_status = 'ok' WHERE ai_summary IS NOT NULL;
