export type PassagePoints = [[number, number], [number, number]];
export type RoomShot = {
  cadBox: [number, number, number, number];
  birdBox: [number, number, number, number];
  passages?: { sightline: string; cad: PassagePoints; bird: PassagePoints }[];
  station: string;
  toward: string;
  visible: string;
};
export type Mark = { id: string; label: string; fact: string; x: number; y: number };
export type Question = Mark & { choices: string[] };
export type PlanSheet = { rooms: Mark[]; questions: Question[] };
export type ReviewIssue = {
  type: string;
  location: string;
  evidence: string;
  fix: string;
  preserve?: string;
  verify?: string;
};
export type ReviewView = 'eye_level' | 'overhead' | 'plan' | 'axonometric' | 'other' | 'unknown';
export type ReviewCheckKey = 'structure' | 'openings' | 'furniture' | 'style';
export type ReviewCheck = {
  key: ReviewCheckKey;
  status: 'pass' | 'fail' | 'unknown';
  location: string;
  observed: string;
};
export type ReviewFrameKind = 'eye_level' | 'overhead' | 'cutaway' | 'multi_room' | 'wrong_room' | 'wrong_view' | 'unknown';
export type ReviewFrame = { kind: ReviewFrameKind; observed: string };
export type ReviewAperture = {
  location: string;
  expected: string;
  actual: string;
  leafGeometry: string;
  handing: string;
  observed: string;
};
export type CandidateReview = {
  status: 'pass' | 'fail' | 'unknown';
  severity: 'none' | 'minor' | 'major';
  confidence?: number;
  issues: ReviewIssue[];
  checks?: ReviewCheck[];
  frame?: ReviewFrame;
  apertures?: ReviewAperture[];
  view?: ReviewView;
  repaired?: boolean;
  recomposed?: boolean;
  targetView?: string;
  skipped?: boolean;
  reason?: string;
  repairError?: string;
  reviewedAt?: string;
};
export type Candidate = {
  subject: string;
  image: string;
  status: 'pass' | 'fail' | 'unknown';
  note: string;
  attempt: number;
  final?: boolean;
  adopted?: boolean;
  repair?: string;
  recompose?: boolean;
  review?: CandidateReview;
};
export type DesignerProject = {
  id: string;
  revision: string;
  style: string;
  phase:
    | 'reading'
    | 'confirm'
    | 'bird'
    | 'approve'
    | 'decision'
    | 'manual'
    | 'rooms'
    | 'done'
    | 'blocked';
  retryPhase?: 'reading' | 'bird' | 'rooms';
  sheet?: PlanSheet;
  roomIssues?: Record<string, string>;
  shots?: Record<string, RoomShot>;
  confirmedNotes?: string[];
  answers: Record<string, string>;
  candidates: Candidate[];
  approved?: string;
  manualReview?: { base: string; image: string; note: string; reviewer: string; at: string };
  message: string;
  source: string;
};
