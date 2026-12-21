-- PERMANENTLY DELETES DATA. Take a full database backup before applying this.
-- There is no undo other than restoring that backup.
--
-- Clears what people did on the portal: simulations, jobs, applications, drives,
-- interviews, offers, tests, courses, results, posts, messages, notifications.
--
-- Keeps every user and what their login needs: roles, universities, colleges,
-- companies, batches, student profiles and resumes, sign-in sessions, invites and
-- consent. Also keeps the lists, question banks, settings and the audit log.
--
-- Rows go child first, with foreign keys left on, in one transaction: if any
-- statement fails, nothing is deleted.

START TRANSACTION;

DELETE FROM `CompanyPost`;
DELETE FROM `JobReport`;
DELETE FROM `PrepPlan`;
DELETE FROM `SavedJob`;
DELETE FROM `JobCourse`;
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
DELETE FROM `AssessmentAssignment`;
DELETE FROM `PostComment`;
DELETE FROM `PostLike`;
DELETE FROM `CounsellingRequest`;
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
DELETE FROM `Placement`;
DELETE FROM `Round`;
DELETE FROM `InterviewProcessRound`;
DELETE FROM `Simulation`;
DELETE FROM `CampusWeek`;
DELETE FROM `WorkSimulation`;
DELETE FROM `LearnCourse`;
DELETE FROM `InterviewProcess`;
DELETE FROM `BaselineTest`;
DELETE FROM `Job`;

COMMIT;
