-- Optional two-factor sign-in with an authenticator app.
ALTER TABLE `User`
  ADD COLUMN `totpSecret` TEXT NULL,
  ADD COLUMN `totpEnabledAt` DATETIME(3) NULL,
  ADD COLUMN `totpLastStep` INTEGER NULL,
  ADD COLUMN `totpRecovery` JSON NULL;
