/**
 * Demo simulations for the company "edulab": `npx tsx src/scripts/seedEdulabTasks.ts`.
 *
 * This one, "A week on the admissions desk", shows every way a task can ask
 * and be answered; six more in different fields are in edulabSimulations.ts.
 *
 * Six tasks, each different - pages to read, every kind of question, and
 * every way of handing in (written, link, and files of the kinds the task
 * chooses: PDF, pictures, Excel/CSV, Word, PowerPoint, video).
 *
 * Saved through the same checks as the company's own editor, as drafts:
 * nothing is shown to students until edulab sends one to Apli.ai and it is
 * approved. Sends nothing. Safe to run again: one already there is left
 * alone. Everything in them is made up.
 */
import { prisma } from '../lib/prisma.js';
import { createSimulation, type SimulationInput } from '../modules/companyApp/companyApp.service.js';
import { MORE_SIMULATIONS } from './edulabSimulations.js';

const COMPANY = 'edulab';
const ADMISSIONS: SimulationInput = {
  title: 'A week on the admissions desk',
  summary:
    'Spend a week on the admissions desk of an education company: read enquiries, sort them, reply to a parent, build an intake tracker and present to families. Each task is answered in a different way.',
  about:
    'Every year thousands of students and parents write to an admissions desk with the same worries: which course, which college, what it costs, what the deadlines are. Answering them well is part operations, part writing, part numbers.\n\nThis simulation walks through one busy week. Each task uses different kinds of question and a different way of handing in, so you try them all: picking answers, dragging into groups and order, writing, sharing a link, and uploading a sheet, a document, a deck or a short video.',
  field: 'Operations',
  level: 'BEGINNER',
  hours: 5,
  skills: ['Clear writing', 'Spreadsheets', 'Prioritising', 'Presenting'],
  tasks: [
    {
      title: 'Read the enquiry',
      brief:
        'Monday morning. An enquiry has come in from a student who wants to study a B.Sc. in Data Science but has not decided where. Read the page about how the desk works, answer the test, then write what you would find out first.',
      learn: ['What a good enquiry reply covers', 'Telling a question from a worry'],
      steps: ['Read "How the desk works"', 'Answer the test', 'Write what you would find out first'],
      handIn: 'Three or four sentences: what you would ask the student before replying, and why.',
      handInKinds: ['text'],
      minutes: 30,
      pages: [
        {
          kind: 'read',
          title: 'How the desk works',
          body:
            'Every enquiry gets a first reply within one working day. The first reply does three things: thanks the person, answers what can be answered now, and asks for what is missing - usually marks, budget, preferred city and the year they want to start.\n\nAn enquiry often carries a worry behind the question. "Is the course recognised?" usually means "Will this help me get a job?". A good reply answers both.\n\nNever promise a seat, a scholarship or a result. Say what is likely and what it depends on.',
        },
        {
          kind: 'check',
          title: 'Quick test: the first reply',
          questions: [
            {
              kind: 'choice',
              multiple: false,
              prompt: 'How soon does every enquiry get a first reply?',
              options: ['Within an hour', 'Within one working day', 'Within a week', 'Only when all details are in'],
              correct: [1],
              explain: 'One working day - even if the reply mainly asks for what is missing.',
            },
            {
              kind: 'choice',
              multiple: true,
              prompt: 'Which of these does the desk usually ask for in a first reply? Pick all that apply.',
              options: ['Marks so far', 'Budget', 'Preferred city', 'A copy of their passport', 'The year they want to start'],
              correct: [0, 1, 2, 4],
              explain: 'Marks, budget, city and start year shape every suggestion. A passport is not needed at this stage.',
            },
            {
              kind: 'choice',
              multiple: false,
              prompt: 'A parent asks: "Can you guarantee my daughter a seat?" What is the right answer?',
              options: [
                'Yes, if they apply through us',
                'No - say what is likely and what it depends on',
                'Ignore the question',
                'Ask them to call the college',
              ],
              correct: [1],
              explain: 'Never promise a seat. Be honest about the chances and what affects them.',
            },
          ],
        },
      ],
    },
    {
      title: 'Sort the inbox',
      brief:
        'By Tuesday the inbox has filled up. Some enquiries are urgent, some need someone else, some can wait. Sort them, put the application steps in order, then share your sorted list as a sheet or doc anyone can open.',
      learn: ['Prioritising an inbox', 'The order of an application'],
      steps: ['Answer the test', 'Put your sorted list in a sheet or doc', 'Share a link anyone can open'],
      handIn: 'A link to a sheet or doc with every enquiry sorted, and one line on why.',
      handInKinds: ['link'],
      minutes: 35,
      pages: [
        {
          kind: 'check',
          title: 'Drag them into place',
          questions: [
            {
              kind: 'sort',
              prompt: 'Drag each enquiry into what you would do with it.',
              groups: ['Reply today', 'Pass to a colleague', 'Can wait this week'],
              items: [
                { text: 'Application closes tomorrow and the form will not upload', group: 0 },
                { text: 'Question about a refund for last year’s fees', group: 1 },
                { text: 'General question about courses starting next year', group: 2 },
                { text: 'Student has an offer and must accept by Friday', group: 0 },
                { text: 'Request for an invoice with the company’s tax details', group: 1 },
                { text: 'Newsletter sign-up', group: 2 },
              ],
              explain: 'A deadline makes it today. Money and paperwork go to whoever owns them. Everything else can wait a few days.',
            },
            {
              kind: 'order',
              prompt: 'Drag the steps of an application into the right order.',
              items: [
                'Shortlist courses with the student',
                'Check eligibility and documents',
                'Fill in and submit the application',
                'Track the college’s reply',
                'Help accept the offer and pay the fee',
              ],
              explain: 'Choose, check, apply, follow up, then close.',
            },
          ],
        },
      ],
    },
    {
      title: 'Reply to a worried parent',
      brief:
        'Wednesday. A parent has written a long, anxious message: their son missed the cut-off at his first-choice college by two marks. Answer the test, then write your reply and upload it as a PDF or a picture of a handwritten draft.',
      learn: ['Writing to someone who is upset', 'Giving options without promising'],
      steps: ['Answer the test', 'Draft the reply', 'Save it as a PDF, or photograph your handwritten draft', 'Upload it'],
      handIn: 'Your reply to the parent, as a PDF or a picture. Half a page is plenty.',
      handInKinds: ['file'],
      fileTypes: ['pdf', 'image'],
      minutes: 40,
      pages: [
        {
          kind: 'check',
          title: 'Say it in your own words',
          questions: [
            {
              kind: 'text',
              prompt: 'In two or three sentences, how would you open your reply to this parent?',
              hint: 'Think about what they need to hear first, before any options.',
              minWords: 20,
              explain: 'Start by acknowledging how they feel and that two marks is close, then move to what can still be done.',
            },
            {
              kind: 'choice',
              multiple: true,
              prompt: 'Which of these are honest options to offer? Pick all that apply.',
              options: [
                'Similar courses at colleges with a lower cut-off',
                'A promise that the first college will make an exception',
                'Waiting for a second merit list, if the college has one',
                'Applying next year with improved marks',
              ],
              correct: [0, 2, 3],
              explain: 'Every option except the promise is real. An exception cannot be promised.',
            },
          ],
        },
      ],
    },
    {
      title: 'Build the intake tracker',
      brief:
        'Thursday. The team keeps losing track of who has applied where. Build a simple tracker: one row per student, with course, college, the date applied, status and next step. Use the eight made-up students listed below, and add a summary showing how many are at each status.\n\nStudents: A. Rao, B. Khan, C. Patil, D. Iyer, E. Shah, F. Nair, G. Joshi, H. Das. Pick sensible courses, colleges and statuses for them.',
      learn: ['Laying out a tracker others can use', 'Counting by status'],
      steps: ['Set up the columns', 'Fill in the eight students', 'Add a count for each status', 'Upload the file, or share a link to it'],
      handIn: 'Your tracker as an Excel or CSV file - or a link to a Google Sheet.',
      handInKinds: ['link', 'file'],
      fileTypes: ['excel'],
      minutes: 50,
      pages: [],
    },
    {
      title: 'Present to families',
      brief:
        'Friday. Twenty families are coming in for an evening session on choosing a course. Make a short deck - five or six slides - on how to choose: interest, eligibility, cost, location and what the course leads to. If you prefer, record a short video of yourself walking through it instead.',
      learn: ['Explaining a decision simply', 'Keeping slides short'],
      steps: ['Plan five or six slides', 'Make the deck', 'Upload it - or a video of you presenting it - or share a link'],
      handIn: 'A PowerPoint deck, or a video of you presenting (up to 50 MB), or a link to slides.',
      handInKinds: ['link', 'file'],
      fileTypes: ['powerpoint', 'pdf', 'video'],
      minutes: 60,
      pages: [
        {
          kind: 'read',
          title: 'What families ask most',
          body:
            'At these sessions the same questions come up every time: Is this course recognised? What will it cost in total, not just in fees? Can my child change course later? What do graduates actually do?\n\nA good session answers these before anyone asks. Keep each slide to one idea and a few words; say the rest out loud.',
        },
      ],
    },
    {
      title: 'Write the weekly report',
      brief:
        'End of the week. Write a short report for the desk manager: how many enquiries came in, what took the most time, one thing that went well and one thing you would change. Hand it in however suits you - written here, as a link, or as a Word or PDF file.',
      learn: ['Summarising a week in a page', 'Suggesting one clear improvement'],
      steps: ['Answer the test', 'Write the report', 'Hand it in your way'],
      handIn: 'A one-page report, written here, as a link, or as a Word or PDF file.',
      handInKinds: ['text', 'link', 'file'],
      fileTypes: ['word', 'pdf'],
      minutes: 35,
      pages: [
        {
          kind: 'check',
          title: 'Before you write',
          questions: [
            {
              kind: 'order',
              prompt: 'Drag the parts of the report into the order the manager will want to read them.',
              items: ['The numbers for the week', 'What took the most time', 'What went well', 'What you would change'],
              explain: 'Facts first, then what they mean, then your suggestion.',
            },
            {
              kind: 'text',
              prompt: 'In one sentence, what is the one change you will suggest?',
              minWords: 8,
            },
          ],
        },
      ],
    },
  ],
};

async function main() {
  const company = await prisma.company.findFirst({
    where: { name: COMPANY },
    select: { id: true, status: true, members: { select: { userId: true }, take: 1 } },
  });
  if (!company) {
    console.log(`No company called ${COMPANY}.`);
    return;
  }
  const author = company.members[0]?.userId;
  if (!author) {
    console.log(`${COMPANY} has no members to write them as.`);
    return;
  }
  for (const def of [ADMISSIONS, ...MORE_SIMULATIONS]) {
    if (await prisma.workSimulation.findFirst({ where: { companyId: company.id, title: def.title } })) {
      console.log(`${def.title}: already there`);
      continue;
    }
    // Saved as a draft, like the company's own: edulab sends it to Apli.ai, which makes it live.
    const sim = await createSimulation(company.id, author, def);
    console.log(`${def.title}: added as a draft - ${def.field}, ${def.level.toLowerCase()}, ${sim.tasks.length} tasks`);
  }
}

main().finally(() => prisma.$disconnect());
