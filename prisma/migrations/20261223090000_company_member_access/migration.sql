-- What each person on a company's team may use, area by area. Null means the
-- role decides, which is how an Owner keeps everything.
ALTER TABLE `CompanyMember` ADD COLUMN `access` JSON NULL;
ALTER TABLE `Invite` ADD COLUMN `companyAccess` JSON NULL;
