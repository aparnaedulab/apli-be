/**
 * Six more demo simulations for "edulab", each in a different field and at a
 * different level - seeded by seedEdulabTasks.ts. Everything is made up.
 *
 *   Fill the open-day seats         Marketing, beginner
 *   Why are students dropping out?  Data, intermediate
 *   Plan next year's scholarships   Finance, intermediate
 *   Build a course finder           Software, advanced
 *   Design the course brochure      Design, beginner
 *   Hire a student counsellor       Human resources, intermediate
 */
import type { SimulationInput } from '../modules/companyApp/companyApp.service.js';

const MARKETING: SimulationInput = {
  title: 'Fill the open-day seats',
  summary:
    'An open day is three weeks away and only a third of the seats are booked. Find out who to reach, write the posts and an email, and plan a small budget to fill the room.',
  about:
    'Marketing for education is about trust more than reach: families decide slowly and listen to people like them. In this simulation you work out who the open day is really for, say it in a way they will believe, and spend a small budget where it counts.',
  field: 'Marketing',
  level: 'BEGINNER',
  hours: 3,
  skills: ['Copywriting', 'Audience research', 'Budgeting'],
  tasks: [
    {
      title: 'Who is it for?',
      brief:
        'Before writing anything, decide who you are trying to reach. Answer the test about the audience, then write a short description of the one family you are writing for.',
      learn: ['Describing an audience', 'Choosing a channel to fit it'],
      steps: ['Answer the test', 'Describe one family in a few sentences'],
      handIn: 'A short description of the family you are writing for: who they are, what worries them, where they spend time online.',
      handInKinds: ['text'],
      minutes: 30,
      pages: [
        {
          kind: 'check',
          title: 'The audience',
          questions: [
            {
              kind: 'sort',
              prompt: 'Drag each channel to the people it reaches best.',
              groups: ['Students', 'Parents'],
              items: [
                { text: 'Short videos on a social app', group: 0 },
                { text: 'A family messaging group', group: 1 },
                { text: 'A post in a college-prep forum', group: 0 },
                { text: 'An email newsletter', group: 1 },
              ],
              explain: 'Students find things themselves; parents often hear about them from people they know.',
            },
            {
              kind: 'choice',
              multiple: false,
              prompt: 'What usually matters most to a parent deciding whether to attend?',
              options: ['A discount on fees', 'Hearing from families like theirs', 'A famous speaker', 'Free food'],
              correct: [1],
              explain: 'Trust comes from people like them. Put a real family’s words up front.',
            },
          ],
        },
      ],
    },
    {
      title: 'Write the posts and the email',
      brief:
        'Write three short social posts and one email inviting families to the open day. Keep each post under 40 words and the email under 150. Share them as a doc, or upload a Word or PDF file.',
      learn: ['Writing short copy', 'One message, said three ways'],
      steps: ['Write three posts', 'Write the email', 'Hand them in as a link, Word or PDF'],
      handIn: 'Three posts and one email, in a doc you link to, or as a Word or PDF file.',
      handInKinds: ['link', 'file'],
      fileTypes: ['word', 'pdf'],
      minutes: 45,
      pages: [],
    },
    {
      title: 'Spend ₹20,000',
      brief:
        'You have ₹20,000 to fill the remaining seats. Plan where it goes - which channel, how much, and what you expect from each - in a small sheet. Then put the steps of the campaign in order.',
      learn: ['Splitting a small budget', 'Estimating what each rupee brings'],
      steps: ['Answer the test', 'Make the budget sheet', 'Upload it'],
      handIn: 'Your budget as an Excel or CSV file: channel, amount, and the bookings you expect.',
      handInKinds: ['file'],
      fileTypes: ['excel'],
      minutes: 40,
      pages: [
        {
          kind: 'check',
          title: 'Plan the campaign',
          questions: [
            {
              kind: 'order',
              prompt: 'Drag the campaign steps into order.',
              items: ['Decide who it is for', 'Write the message', 'Choose the channels', 'Launch and watch bookings', 'Move money to what works'],
              explain: 'Audience, message, channel, then learn and adjust.',
            },
          ],
        },
      ],
    },
  ],
};

const DATA: SimulationInput = {
  title: 'Why are students dropping out?',
  summary:
    'One in five students leaves a course before the end of the first year. Clean the enrolment data, find the pattern, and explain it to the leadership team in a page and a chart.',
  about:
    'Dropout numbers hide real stories: a fee that was due at the wrong time, a course that was not what was promised, a long commute. Data can show where to look. In this simulation you clean a messy export, find the pattern and say what it means - without claiming more than the numbers show.',
  field: 'Data',
  level: 'INTERMEDIATE',
  hours: 5,
  skills: ['Data cleaning', 'Spreadsheets', 'Charts', 'Clear writing'],
  tasks: [
    {
      title: 'Clean the export',
      brief:
        'The enrolment export has rows from three branches: course, branch, start month, fee plan, distance from home and whether the student left. Some rows are duplicated, some dates are in two formats and some branches are spelt three ways. Make up a similar sheet of at least 40 rows, clean it, and upload it.',
      learn: ['Finding duplicates', 'Making categories consistent', 'Keeping a note of what you changed'],
      steps: ['Answer the test', 'Clean the sheet', 'Add a tab listing what you changed', 'Upload it'],
      handIn: 'Your cleaned sheet as Excel or CSV, with a note of every change.',
      handInKinds: ['file'],
      fileTypes: ['excel'],
      minutes: 60,
      pages: [
        {
          kind: 'check',
          title: 'Cleaning choices',
          questions: [
            {
              kind: 'choice',
              multiple: true,
              prompt: 'Which of these should you fix before analysing? Pick all that apply.',
              options: [
                '"Pune", "pune" and "PUNE " as separate branches',
                'Two identical rows for one student',
                'Students who left in month 2',
                'Dates written as 03/04 and 2026-04-03',
              ],
              correct: [0, 1, 3],
              explain: 'Students who left are the data you are studying - not a mistake.',
            },
            {
              kind: 'choice',
              multiple: false,
              prompt: 'A row has no distance from home. What is the best thing to do?',
              options: ['Delete the row', 'Fill in the average distance', 'Leave it blank and note how many are missing', 'Guess from the branch'],
              correct: [2],
              explain: 'Filling or deleting changes the answer quietly. Leave it and say how many are missing.',
            },
          ],
        },
      ],
    },
    {
      title: 'Find the pattern',
      brief:
        'Using your clean sheet, compare who left with who stayed by fee plan, distance and start month. Answer the test, then share your analysis - a sheet with a pivot table, or a notebook.',
      learn: ['Comparing groups fairly', 'Rates, not counts'],
      steps: ['Answer the test', 'Compare dropout rates by each factor', 'Share your analysis as a link or file'],
      handIn: 'A link to your sheet or notebook, or the file itself.',
      handInKinds: ['link', 'file'],
      fileTypes: ['excel', 'pdf'],
      minutes: 60,
      pages: [
        {
          kind: 'check',
          title: 'Reading the numbers',
          questions: [
            {
              kind: 'choice',
              multiple: false,
              prompt: 'Branch A lost 30 students and Branch B lost 20. What do you need before saying A is worse?',
              options: ['Nothing - 30 is more', 'How many students each branch started with', 'The branch managers’ names', 'Last year’s fees'],
              correct: [1],
              explain: '30 of 300 is 10%; 20 of 100 is 20%. Compare rates.',
            },
            {
              kind: 'sort',
              prompt: 'Drag each statement to what the data can and cannot tell you.',
              groups: ['The data can show this', 'The data cannot show this'],
              items: [
                { text: 'Students on the one-time fee plan left more often', group: 0 },
                { text: 'The fee plan caused them to leave', group: 1 },
                { text: 'Dropout was highest for students living over 20 km away', group: 0 },
                { text: 'Students left because the teaching was poor', group: 1 },
              ],
              explain: 'The data shows patterns. Causes need conversations with students.',
            },
          ],
        },
      ],
    },
    {
      title: 'Tell leadership',
      brief:
        'Leadership has ten minutes. Write a one-page summary with one chart: what you found, how sure you are, and the one thing worth trying first. Upload it as a PDF, or upload the chart as a picture and write the summary here.',
      learn: ['One chart, one message', 'Saying how sure you are'],
      steps: ['Answer the test', 'Pick the one chart that matters', 'Write the page and hand it in'],
      handIn: 'A one-page PDF with one chart - or the chart as a picture and your summary written here.',
      handInKinds: ['text', 'file'],
      fileTypes: ['pdf', 'image'],
      minutes: 45,
      pages: [
        {
          kind: 'check',
          title: 'Before you write',
          questions: [
            {
              kind: 'text',
              prompt: 'In one or two sentences, what is the single most important finding?',
              minWords: 12,
              explain: 'If you cannot say it in two sentences, leadership will not remember it.',
            },
          ],
        },
      ],
    },
  ],
};

const FINANCE: SimulationInput = {
  title: 'Plan next year’s scholarships',
  summary:
    'The company sets aside ₹25 lakh a year for scholarships. Work out how many students it can support, who should get them, and how to explain the plan to the finance head.',
  about:
    'A scholarship budget is a promise made years in advance: overspend, and a student loses support half-way through a course. In this simulation you model the budget, set fair rules and check the plan holds if more students apply than expected.',
  field: 'Finance',
  level: 'INTERMEDIATE',
  hours: 4,
  skills: ['Budgeting', 'Spreadsheets', 'Fairness rules'],
  tasks: [
    {
      title: 'Model the budget',
      brief:
        'Scholarships cover 25%, 50% or 100% of a ₹1,20,000 yearly fee, for a three-year course. Build a sheet showing how many of each you can give with ₹25 lakh a year - remembering that each one runs for three years.',
      learn: ['Multi-year commitments', 'Testing a budget with scenarios'],
      steps: ['Answer the test', 'Build the model', 'Add a scenario where 30% more students apply', 'Upload the sheet'],
      handIn: 'Your model as an Excel or CSV file, with the scenario on its own tab.',
      handInKinds: ['file'],
      fileTypes: ['excel'],
      minutes: 60,
      pages: [
        {
          kind: 'check',
          title: 'The numbers',
          questions: [
            {
              kind: 'choice',
              multiple: false,
              prompt: 'A 50% scholarship on a ₹1,20,000 fee costs how much over a three-year course?',
              options: ['₹60,000', '₹1,20,000', '₹1,80,000', '₹3,60,000'],
              correct: [2],
              explain: '₹60,000 a year for three years is ₹1,80,000.',
            },
            {
              kind: 'choice',
              multiple: false,
              prompt: 'In the second year, why is less money free for new scholarships?',
              options: ['Fees go down', 'Last year’s students still need their second year paid', 'The budget halves', 'Fewer students apply'],
              correct: [1],
              explain: 'Every scholarship carries forward. Year two pays for two intakes.',
            },
          ],
        },
      ],
    },
    {
      title: 'Set fair rules',
      brief:
        'Decide who gets a scholarship. Sort the possible rules, put the steps of a fair process in order, then write the rules in plain words - here, or as a Word or PDF file.',
      learn: ['Writing rules people can check', 'Balancing need and merit'],
      steps: ['Answer the test', 'Write the rules'],
      handIn: 'Your scholarship rules in plain words: who can apply, how you decide, and how a student can appeal.',
      handInKinds: ['text', 'file'],
      fileTypes: ['word', 'pdf'],
      minutes: 40,
      pages: [
        {
          kind: 'check',
          title: 'Fair or not?',
          questions: [
            {
              kind: 'sort',
              prompt: 'Drag each rule to whether it is fair to use.',
              groups: ['Fair to use', 'Not fair to use'],
              items: [
                { text: 'Family income below a stated limit', group: 0 },
                { text: 'Marks in the entrance test', group: 0 },
                { text: 'Whether the parent knows a staff member', group: 1 },
                { text: 'First come, first served on the day forms open', group: 1 },
                { text: 'A short written statement, marked by two people', group: 0 },
              ],
              explain: 'Fair rules can be checked, and do not favour who you know or who is online first.',
            },
            {
              kind: 'order',
              prompt: 'Drag the steps of the process into order.',
              items: ['Publish the rules', 'Collect applications', 'Check documents', 'Score and decide', 'Tell every applicant, with a way to appeal'],
            },
          ],
        },
      ],
    },
    {
      title: 'Brief the finance head',
      brief:
        'The finance head wants a short deck: the budget, the rules, and what happens if 30% more students apply. Five slides at most. Upload the deck, or share a link to it.',
      learn: ['Presenting numbers simply'],
      steps: ['Make five slides', 'Upload them or share a link'],
      handIn: 'A PowerPoint or PDF deck of up to five slides, or a link to it.',
      handInKinds: ['link', 'file'],
      fileTypes: ['powerpoint', 'pdf'],
      minutes: 40,
      pages: [],
    },
  ],
};

const SOFTWARE: SimulationInput = {
  title: 'Build a course finder',
  summary:
    'Students keep asking which course fits their marks and budget. Build a small course finder: a page where they enter marks, budget and city and see the courses that fit.',
  about:
    'Good tools for students are simple, fast and honest about what they do not know. In this simulation you design the data, build a small working page and show how you tested it. Any language or framework is fine.',
  field: 'Software',
  level: 'ADVANCED',
  hours: 8,
  skills: ['JavaScript', 'Data modelling', 'Testing', 'Accessibility'],
  tasks: [
    {
      title: 'Shape the data',
      brief:
        'A course has a name, a college, a city, a yearly fee, a minimum mark and a duration. Answer the test, then write the data for at least ten made-up courses and share it.',
      learn: ['Choosing a type for each field', 'Keeping sample data realistic'],
      steps: ['Answer the test', 'Write the course data', 'Upload it as CSV, or link to it'],
      handIn: 'Your course data as a CSV file, or a link to a JSON or CSV file in a repository.',
      handInKinds: ['link', 'file'],
      fileTypes: ['excel'],
      minutes: 45,
      pages: [
        {
          kind: 'check',
          title: 'Data choices',
          questions: [
            {
              kind: 'choice',
              multiple: false,
              prompt: 'How should the yearly fee be stored?',
              options: ['As text like "₹1.2 lakh"', 'As a whole number of rupees', 'As a decimal number of lakhs', 'In a separate table per city'],
              correct: [1],
              explain: 'A whole number of rupees can be compared and added up without surprises.',
            },
            {
              kind: 'choice',
              multiple: true,
              prompt: 'Which fields should a student be able to filter by? Pick all that apply.',
              options: ['City', 'Yearly fee', 'Minimum mark', 'The database id'],
              correct: [0, 1, 2],
            },
          ],
        },
      ],
    },
    {
      title: 'Build it',
      brief:
        'Build the page: three inputs (marks, budget, city) and a list of the courses that fit, cheapest first. It should work with a keyboard alone and say clearly when nothing fits. Share a link to the repository, or upload the code as a ZIP.',
      learn: ['Filtering and sorting', 'Empty states', 'Keyboard access'],
      steps: ['Build the page', 'Check it with only a keyboard', 'Share the repository or upload a ZIP'],
      handIn: 'A link to your repository (and a live page if you have one), or the code as a ZIP.',
      handInKinds: ['link', 'file'],
      fileTypes: ['zip'],
      minutes: 180,
      pages: [],
    },
    {
      title: 'Show it working',
      brief:
        'Record a short screen video - two minutes is enough - showing the finder working, including what happens when nothing fits. Put your testing steps in order, and say what you would test next.',
      learn: ['Showing your work', 'Thinking about edge cases'],
      steps: ['Answer the test', 'Record the video', 'Upload it with a line on what you would test next'],
      handIn: 'A screen recording up to 50 MB, and a line on what you would test next.',
      handInKinds: ['text', 'file'],
      fileTypes: ['video'],
      minutes: 45,
      pages: [
        {
          kind: 'check',
          title: 'Testing',
          questions: [
            {
              kind: 'order',
              prompt: 'Drag these checks into the order you would run them.',
              items: ['It loads with no errors', 'A normal search shows the right courses', 'A search with no matches says so clearly', 'It works with only a keyboard'],
            },
            {
              kind: 'text',
              prompt: 'What is one input that might break your finder?',
              minWords: 6,
              explain: 'Think about empty values, letters in the marks box, or a budget of zero.',
            },
          ],
        },
      ],
    },
  ],
};

const DESIGN: SimulationInput = {
  title: 'Design the course brochure',
  summary:
    'The two-page course brochure is crowded and nobody reads it. Redesign it so a parent can understand the course in thirty seconds.',
  about:
    'A brochure is read in a hurry, often on a phone, sometimes in a second language. In this simulation you decide what matters, lay it out clearly and check it with someone who has never seen it.',
  field: 'Design',
  level: 'BEGINNER',
  hours: 3,
  skills: ['Layout', 'Hierarchy', 'Writing for skimming'],
  tasks: [
    {
      title: 'What matters most?',
      brief:
        'Before designing, decide what goes where. Sort the brochure’s content by how much it matters to a parent, then sketch a layout on paper and upload a photo of it.',
      learn: ['Ranking content', 'Sketching before designing'],
      steps: ['Answer the test', 'Sketch a layout on paper', 'Photograph it and upload'],
      handIn: 'A photo of your paper sketch.',
      handInKinds: ['file'],
      fileTypes: ['image'],
      minutes: 30,
      pages: [
        {
          kind: 'check',
          title: 'First things first',
          questions: [
            {
              kind: 'sort',
              prompt: 'Drag each piece of content to where it belongs.',
              groups: ['On the front', 'Inside', 'Leave out'],
              items: [
                { text: 'Course name and what it leads to', group: 0 },
                { text: 'Total cost per year', group: 0 },
                { text: 'Week-by-week syllabus', group: 1 },
                { text: 'A history of the company since it began', group: 2 },
                { text: 'How to apply, and the deadline', group: 0 },
                { text: 'Faculty profiles', group: 1 },
              ],
              explain: 'The front answers what, how much and how to apply. Details go inside.',
            },
          ],
        },
      ],
    },
    {
      title: 'Make it',
      brief:
        'Design the brochure in any tool. Use one typeface, two heading sizes and a clear order. Upload it as a PDF or pictures, or share a link to the design file.',
      learn: ['Visual hierarchy', 'White space'],
      steps: ['Design both pages', 'Export as PDF or pictures, or share a link'],
      handIn: 'Your brochure as a PDF or pictures, or a link to the design.',
      handInKinds: ['link', 'file'],
      fileTypes: ['pdf', 'image'],
      minutes: 90,
      pages: [],
    },
    {
      title: 'Test it with someone',
      brief:
        'Show your brochure for thirty seconds to someone who has not seen it, then ask what the course is, what it costs and how to apply. Write down what they got right and what you changed.',
      learn: ['A quick comprehension test', 'Changing a design from what you saw'],
      steps: ['Answer the test', 'Run the test', 'Write what you learned'],
      handIn: 'What your tester understood, what they missed, and what you changed.',
      handInKinds: ['text'],
      minutes: 30,
      pages: [
        {
          kind: 'check',
          title: 'Running the test',
          questions: [
            {
              kind: 'choice',
              multiple: false,
              prompt: 'Your tester could not find the deadline. What is the best next step?',
              options: ['Explain it to them', 'Make the deadline easier to see and test again', 'Find a different tester', 'Add a second deadline'],
              correct: [1],
            },
          ],
        },
      ],
    },
  ],
};

const HR: SimulationInput = {
  title: 'Hire a student counsellor',
  summary:
    'The admissions team needs a new student counsellor before the busy season. Write the job post, screen the applicants fairly and plan the interview.',
  about:
    'Hiring well is mostly about being clear: what the job really is, what good looks like, and judging everyone the same way. In this simulation you write a post that attracts the right people, screen fairly and design an interview that tests the real work.',
  field: 'Human resources',
  level: 'INTERMEDIATE',
  hours: 3,
  skills: ['Job descriptions', 'Fair screening', 'Interview design'],
  tasks: [
    {
      title: 'Write the job post',
      brief:
        'Write a job post for a student counsellor: what they do in a normal week, what they must be good at, what they do not need, the pay range and how to apply. Keep it under 400 words and upload it as Word or PDF.',
      learn: ['Describing a job honestly', 'Must-haves versus nice-to-haves'],
      steps: ['Answer the test', 'Write the post', 'Upload it'],
      handIn: 'Your job post as a Word or PDF file.',
      handInKinds: ['file'],
      fileTypes: ['word', 'pdf'],
      minutes: 40,
      pages: [
        {
          kind: 'check',
          title: 'Must-haves',
          questions: [
            {
              kind: 'sort',
              prompt: 'Drag each requirement to where it belongs in the post.',
              groups: ['Must have', 'Nice to have', 'Leave out'],
              items: [
                { text: 'Explains things clearly to worried families', group: 0 },
                { text: 'Knows how college admissions work in India', group: 0 },
                { text: 'Speaks a second Indian language', group: 1 },
                { text: 'Under 30 years old', group: 2 },
                { text: 'Has used a spreadsheet', group: 1 },
              ],
              explain: 'Age has nothing to do with the work and has no place in a job post.',
            },
          ],
        },
      ],
    },
    {
      title: 'Screen the applicants',
      brief:
        'Forty people applied. Decide how you will shortlist them the same way for everyone: answer the test, then write your screening checklist here.',
      learn: ['Screening against the job, not the look of a CV'],
      steps: ['Answer the test', 'Write a checklist of what you score and how'],
      handIn: 'Your screening checklist: what you score, out of how much, and what a pass looks like.',
      handInKinds: ['text'],
      minutes: 30,
      pages: [
        {
          kind: 'check',
          title: 'Fair screening',
          questions: [
            {
              kind: 'choice',
              multiple: true,
              prompt: 'Which of these make screening fairer? Pick all that apply.',
              options: [
                'Score every applicant on the same checklist',
                'Hide names while scoring',
                'Shortlist people from your own college',
                'Have two people score each application',
              ],
              correct: [0, 1, 3],
            },
          ],
        },
      ],
    },
    {
      title: 'Plan the interview',
      brief:
        'Design a 45-minute interview that tests the real work, including a short role-play with a worried parent. Put the parts in order, then share your plan as a doc or upload it.',
      learn: ['Testing the real work in an interview', 'Scoring answers the same way'],
      steps: ['Answer the test', 'Write the plan with questions and scoring', 'Share or upload it'],
      handIn: 'Your interview plan: the parts, the questions, and how you will score each.',
      handInKinds: ['link', 'file'],
      fileTypes: ['word', 'pdf'],
      minutes: 45,
      pages: [
        {
          kind: 'check',
          title: 'The interview',
          questions: [
            {
              kind: 'order',
              prompt: 'Drag the parts of the interview into order.',
              items: [
                'Welcome and what to expect',
                'Questions about past work',
                'Role-play with a worried parent',
                'Their questions for you',
                'Next steps and when they will hear',
              ],
            },
          ],
        },
      ],
    },
  ],
};

export const MORE_SIMULATIONS: SimulationInput[] = [MARKETING, DATA, FINANCE, SOFTWARE, DESIGN, HR];
