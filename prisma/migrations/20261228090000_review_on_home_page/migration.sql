-- A student's own yes to their review appearing, without their name, on the home page.
ALTER TABLE `WorkSimulationReview` ADD COLUMN `onHomePage` BOOLEAN NOT NULL DEFAULT false;
