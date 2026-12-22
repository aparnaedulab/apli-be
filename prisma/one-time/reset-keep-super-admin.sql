-- ONE-TIME RESET. Run by hand, once, on the database you mean to empty. NOT a migration.
--
-- PERMANENTLY DELETES everything except:
--   * the super admin login(s): platform admins holding the admin.super role
--   * what ships with the app: roles, settings, course/branch/industry/skill/
--     college-type lists, the college directory for sign-up, platform job options,
--     the aptitude and interview question banks, and the audit log.
-- Every other user, university, college, company, student, simulation, job, test
-- and message goes. Everyone, the super admin included, is signed out.
--
-- Back up first; restoring that backup is the only undo.
--   mysql -h HOST -P PORT -u USER -p DATABASE < reset-keep-super-admin.sql
-- It stops at the first error, and nothing is deleted unless every step works.

DROP TEMPORARY TABLE IF EXISTS `keep_users`;
CREATE TEMPORARY TABLE `keep_users` AS
  SELECT am.`userId` FROM `AdminMember` am JOIN `PlatformRole` r ON r.`id` = am.`roleId`
  WHERE r.`key` = 'admin.super' AND am.`tenantId` IS NULL;

-- Refuses to run (error: Column 'ok' cannot be null) if there is no super admin to keep.
DROP TEMPORARY TABLE IF EXISTS `keep_guard`;
CREATE TEMPORARY TABLE `keep_guard` (`ok` INT NOT NULL);
INSERT INTO `keep_guard` SELECT IF(COUNT(*) > 0, 1, NULL) FROM `keep_users`;

START TRANSACTION;

DELETE FROM `TenantModule`;
DELETE FROM `TenantProgram`;
DELETE FROM `ProgramAlias`;
DELETE FROM `StudentIntakePolicy`;
DELETE FROM `AdminMember` WHERE `userId` NOT IN (SELECT `userId` FROM `keep_users`);
DELETE FROM `CampusMember`;
DELETE FROM `CompanyPost`;
DELETE FROM `JobReport`;
DELETE FROM `ConsentRecord`;
DELETE FROM `CompanyMember`;
DELETE FROM `Education`;
DELETE FROM `Experience`;
DELETE FROM `Project`;
DELETE FROM `Resume`;
DELETE FROM `CandidateSkill`;
DELETE FROM `BatchMembership`;
DELETE FROM `PrepPlan`;
DELETE FROM `SavedJob`;
DELETE FROM `JobCourse`;
DELETE FROM `JobOption` WHERE `companyId` IS NOT NULL;
DELETE FROM `JobPostingBatch`;
DELETE FROM `JobTerm`;
DELETE FROM `JobSpecialisation`;
DELETE FROM `JobSkill`;
DELETE FROM `JobTeamMember`;
DELETE FROM `JobGradYear`;
DELETE FROM `RoundResult`;
DELETE FROM `InterviewSlot`;
DELETE FROM `InterviewVideoAnswer`;
DELETE FROM `CallVisit`;
DELETE FROM `CodePad`;
DELETE FROM `CodeQuestion`;
DELETE FROM `GroupDiscussionSeat`;
DELETE FROM `InterviewRoundFeedback`;
DELETE FROM `StatusEvent`;
DELETE FROM `CampusDriveJob`;
DELETE FROM `CampusDriveRegistration`;
DELETE FROM `Notice`;
DELETE FROM `Notification`;
DELETE FROM `Invite`;
DELETE FROM `user_sessions`;
DELETE FROM `InternshipMilestone`;
DELETE FROM `InternshipEvaluation`;
DELETE FROM `InternshipLog`;
DELETE FROM `ReadinessCheck`;
DELETE FROM `AptitudeAttempt`;
DELETE FROM `BaselineQuestion`;
DELETE FROM `BaselineAttempt`;
DELETE FROM `MockAnswer`;
DELETE FROM `SimulationSubmission`;
DELETE FROM `CampusStory`;
DELETE FROM `ShowcaseProfile`;
DELETE FROM `ShowcaseInvite`;
DELETE FROM `EmployerContact`;
DELETE FROM `EmployerInteraction`;
DELETE FROM `DriveRoom`;
DELETE FROM `DriveCheckIn`;
DELETE FROM `JoiningTracker`;
DELETE FROM `ProcessRating`;
DELETE FROM `ReliabilityMark`;
DELETE FROM `GdSession`;
DELETE FROM `WellbeingEntry`;
DELETE FROM `SoftSkillAttempt`;
DELETE FROM `MicroApplication`;
DELETE FROM `CampusWeekRegistration`;
DELETE FROM `AlumniProfile`;
DELETE FROM `AlumniAnswer`;
DELETE FROM `ReferralRequest`;
DELETE FROM `PooledDriveMember`;
DELETE FROM `WhatsAppMessage`;
DELETE FROM `TenantCompany`;
DELETE FROM `AssessmentAssignment`;
DELETE FROM `PostComment`;
DELETE FROM `PostLike`;
DELETE FROM `CounsellingRequest`;
DELETE FROM `HelpQuestion`;
DELETE FROM `InterviewQuestion`;
DELETE FROM `PartnerRequest`;
DELETE FROM `WorkSimulationTaskDone`;
DELETE FROM `WorkSimulationReview`;
DELETE FROM `WorkSimulationCheckAnswer`;
DELETE FROM `WorkSimulationCheckAttempt`;
DELETE FROM `WorkSimulationShare`;
DELETE FROM `DashboardDismissal`;
DELETE FROM `InternshipOffer`;
DELETE FROM `LearnQuestion`;
DELETE FROM `LearnProgress`;
DELETE FROM `TestTrace`;
DELETE FROM `GrievanceMessage`;
DELETE FROM `TestSchedule`;
DELETE FROM `JobOpen`;
DELETE FROM `WorkSimulationOpen`;
DELETE FROM `LiveSessionSeat`;
DELETE FROM `MailCampaign`;
DELETE FROM `SupportMessage`;
DELETE FROM `Batch`;
DELETE FROM `JobPosting`;
DELETE FROM `Application`;
DELETE FROM `VideoInterviewQuestion`;
DELETE FROM `InterviewInvite`;
DELETE FROM `GroupDiscussion`;
DELETE FROM `CampusDrive`;
DELETE FROM `Internship`;
DELETE FROM `MockInterviewSession`;
DELETE FROM `SimulationTask`;
DELETE FROM `SimulationEnrolment`;
DELETE FROM `EmployerRelation`;
DELETE FROM `MicroProject`;
DELETE FROM `CampusWeekEvent`;
DELETE FROM `AlumniQuestion`;
DELETE FROM `PooledDrive`;
DELETE FROM `Assessment`;
DELETE FROM `Post`;
DELETE FROM `WorkSimulationTask`;
DELETE FROM `WorkSimulationRun`;
DELETE FROM `LearnLesson`;
DELETE FROM `Grievance`;
DELETE FROM `LiveSession`;
DELETE FROM `SupportTicket`;
DELETE FROM `Candidate`;
DELETE FROM `Placement`;
DELETE FROM `Round`;
DELETE FROM `InterviewProcessRound`;
DELETE FROM `Simulation`;
DELETE FROM `CampusWeek`;
DELETE FROM `WorkSimulation`;
DELETE FROM `LearnCourse`;
DELETE FROM `CollegeProgram`;
DELETE FROM `InterviewProcess`;
DELETE FROM `BaselineTest`;
DELETE FROM `College`;
DELETE FROM `Job`;
DELETE FROM `Tenant`;
DELETE FROM `Company`;
DELETE FROM `User` WHERE `id` NOT IN (SELECT `userId` FROM `keep_users`);

COMMIT;

SELECT (SELECT COUNT(*) FROM `User`) AS users_left, (SELECT COUNT(*) FROM `College`) AS colleges, (SELECT COUNT(*) FROM `Company`) AS companies;
