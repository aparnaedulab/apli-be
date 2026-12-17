-- Which students have opened a simulation's page, once each. Companies see the count only.
CREATE TABLE `WorkSimulationOpen` (
  `simulationId` VARCHAR(191) NOT NULL,
  `candidateId` VARCHAR(191) NOT NULL,
  `firstAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `WorkSimulationOpen_candidateId_idx`(`candidateId`),
  PRIMARY KEY (`simulationId`, `candidateId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `WorkSimulationOpen` ADD CONSTRAINT `WorkSimulationOpen_simulationId_fkey`
  FOREIGN KEY (`simulationId`) REFERENCES `WorkSimulation`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `WorkSimulationOpen` ADD CONSTRAINT `WorkSimulationOpen_candidateId_fkey`
  FOREIGN KEY (`candidateId`) REFERENCES `Candidate`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
