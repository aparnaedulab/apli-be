import ExcelJS from 'exceljs';
import type { driveReadiness, listSchedules, readinessReport } from './mis.service.js';

/**
 * The MIS console's downloads: one workbook per report, a sheet per view,
 * with plain headings a reader outside Apli.ai can follow.
 */

type Readiness = Awaited<ReturnType<typeof readinessReport>>;
type Schedules = Awaited<ReturnType<typeof listSchedules>>;
type Drive = Awaited<ReturnType<typeof driveReadiness>>;

function sheet(wb: ExcelJS.Workbook, name: string, columns: { header: string; key: string; width?: number }[], rows: object[]) {
  const ws = wb.addWorksheet(name);
  ws.columns = columns.map((c) => ({ ...c, width: c.width ?? Math.max(12, c.header.length + 2) }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  for (const r of rows) ws.addRow(r);
  return ws;
}

const book = () => {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Apli.ai';
  wb.created = new Date();
  return wb;
};

export async function readinessWorkbook(r: Readiness): Promise<ExcelJS.Buffer> {
  const wb = book();
  const areaCols = Object.entries(r.areaLabels).map(([k, label]) => ({ header: `${label} (avg)`, key: k, width: 18 }));
  const cols = (first: { header: string; key: string; width?: number }[]) => [
    ...first,
    { header: 'Students', key: 'students' },
    { header: 'Measured', key: 'measured' },
    { header: 'Average readiness', key: 'average', width: 18 },
    { header: `Ready (${r.readyAt}+)`, key: 'ready' },
    { header: `Nearly (${r.nearlyAt}-${r.readyAt - 1})`, key: 'nearly', width: 16 },
    { header: 'Not yet', key: 'notYet' },
    { header: 'Not measured', key: 'notMeasured', width: 14 },
    ...areaCols,
  ];
  const flat = <T extends { areas: Readiness['total']['areas'] }>(x: T) => ({
    ...x,
    ...Object.fromEntries(Object.entries(x.areas).map(([k, v]) => [k, v.average])),
  });
  sheet(wb, 'By college', cols([{ header: 'College', key: 'name', width: 40 }]), r.colleges.map(flat));
  sheet(
    wb,
    'By batch',
    cols([
      { header: 'College', key: 'college', width: 40 },
      { header: 'Batch', key: 'name', width: 28 },
      { header: 'Graduating', key: 'graduationYear' },
    ]),
    r.batches.map(flat),
  );
  sheet(wb, 'Institution', cols([{ header: 'Scope', key: 'scope', width: 20 }]), [flat({ scope: 'All students', ...r.total })]);
  return wb.xlsx.writeBuffer();
}

export async function schedulesWorkbook(rows: Schedules): Promise<ExcelJS.Buffer> {
  const wb = book();
  sheet(
    wb,
    'Scheduled tests',
    [
      { header: 'Test', key: 'test', width: 36 },
      { header: 'College', key: 'college', width: 36 },
      { header: 'Batch', key: 'batch', width: 24 },
      { header: 'Opens', key: 'opensAt', width: 18 },
      { header: 'Closes', key: 'closesAt', width: 18 },
      { header: 'State', key: 'state' },
      { header: 'Students', key: 'students' },
      { header: 'Took it in time', key: 'onTime', width: 16 },
      { header: 'Took it late', key: 'late' },
      { header: 'Started, not finished', key: 'started', width: 20 },
      { header: 'Not started', key: 'notStarted' },
      { header: 'Average % (in time)', key: 'averagePercent', width: 18 },
    ],
    rows.map((r) => ({ ...r, test: r.test.title, college: r.batch.college, batch: r.batch.name })),
  );
  return wb.xlsx.writeBuffer();
}

export async function driveWorkbook(d: Drive): Promise<ExcelJS.Buffer> {
  const wb = book();
  sheet(
    wb,
    'Ready for the drive',
    [
      { header: 'Name', key: 'name', width: 28 },
      { header: 'Email', key: 'email', width: 34 },
      { header: 'Roll no.', key: 'rollNo' },
      { header: 'Batch', key: 'batch', width: 22 },
      { header: 'Branch', key: 'branch', width: 22 },
      { header: 'Record verified', key: 'verified', width: 15 },
      { header: 'Ready for this drive', key: 'score', width: 20 },
      { header: 'Band', key: 'band', width: 14 },
      { header: 'Overall readiness', key: 'overall', width: 18 },
      { header: 'Not measured yet', key: 'unmeasured', width: 30 },
      { header: 'Skills missing', key: 'missingSkills', width: 30 },
      { header: 'Eligible roles', key: 'roles', width: 36 },
    ],
    d.students.map((s) => ({
      ...s,
      verified: s.verified ? 'Yes' : 'No',
      unmeasured: s.unmeasured.join(', '),
      missingSkills: s.missingSkills.join(', '),
      roles: s.roles.join(', '),
    })),
  );
  return wb.xlsx.writeBuffer();
}
