-- Recover only explicit historical lineage. Other legacy jobs intentionally remain singletons.
UPDATE job SET operation_id = (
  SELECT d.crawl_id FROM site_crawl_download d JOIN site_crawl c ON c.id=d.crawl_id
  WHERE d.job_id=job.id ORDER BY c.created_at,d.crawl_id LIMIT 1
), operation_name='Website import'
WHERE operation_id IS NULL AND EXISTS (SELECT 1 FROM site_crawl_download d WHERE d.job_id=job.id);
--> statement-breakpoint
UPDATE job SET operation_id=id, operation_name='Website import'
WHERE operation_id IS NULL AND type='site.crawl';
