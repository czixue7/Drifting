CREATE TABLE `project_cloud_removal` (
	`project_id` text PRIMARY KEY NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
DROP TRIGGER trg_sync_connect_attempt_completed_update;
--> statement-breakpoint
CREATE TRIGGER `trg_sync_connect_attempt_completed_update`
BEFORE UPDATE OF `state`, `completed_at` ON `sync_connect_attempt`
FOR EACH ROW
WHEN NEW.`state` = 'completed' AND (
  EXISTS (
    SELECT 1
    FROM `sync_connect_generation_attempt` AS `generation_attempt`
    WHERE `generation_attempt`.`attempt_id` = NEW.`attempt_id`
      AND (
        `generation_attempt`.`state` <> 'activated'
        OR `generation_attempt`.`activation_receipt` IS NULL
        OR `generation_attempt`.`activated_at` IS NULL
      )
  )
  OR (
    NEW.`kind` NOT IN ('connect', 'restore')
    AND EXISTS (
      SELECT 1
      FROM `sync_generation` AS `generation`
      WHERE `generation`.`status` IN ('active', 'staged')
        AND NOT EXISTS (SELECT 1 FROM project_cloud_removal WHERE project_id = generation.project_id)
        AND NOT EXISTS (
          SELECT 1
          FROM `sync_connect_generation_attempt` AS `generation_attempt`
          WHERE `generation_attempt`.`attempt_id` = NEW.`attempt_id`
            AND (
              `generation_attempt`.`source_sync_generation_id` = `generation`.`sync_generation_id`
              OR `generation_attempt`.`target_sync_generation_id` = `generation`.`sync_generation_id`
            )
        )
    )
  )
)
BEGIN
  SELECT RAISE(ABORT, 'sync connect attempt is missing a sync generation activation receipt');
END;
