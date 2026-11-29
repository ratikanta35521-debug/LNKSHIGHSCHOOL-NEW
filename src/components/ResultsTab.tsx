import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  GraduationCap,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { formatShortDate } from '../constants';
import { createTranslator } from '../i18n';
import { apiRequest } from '../lib/api';
import { AuthUser, ExamResult, Language, SubjectMark } from '../types';

interface ResultsTabProps {
  user: AuthUser;
  lang: Language;
  logoUrl: string;
}

const DEFAULT_SUBJECT_TEMPLATES: SubjectMark[] = [
  { name: 'MIL Odia', marks: 0, max_marks: 100, pass_marks: 33 },
  { name: 'English', marks: 0, max_marks: 100, pass_marks: 33 },
  { name: 'Mathematics', marks: 0, max_marks: 100, pass_marks: 33 },
  { name: 'Physical Science', marks: 0, max_marks: 100, pass_marks: 33 },
  { name: 'Life Science', marks: 0, max_marks: 100, pass_marks: 33 },
  { name: 'History & Political Science', marks: 0, max_marks: 100, pass_marks: 33 },
  { name: 'Geography', marks: 0, max_marks: 100, pass_marks: 33 },
  { name: 'Sanskrit', marks: 0, max_marks: 100, pass_marks: 33 },
];

const EXAM_PRESETS = [
  'Half-Yearly Examination 2026-27',
  'Annual Examination 2026-27',
  'Pre-Board Examination 2026-27',
  'Unit Test 1 (2026-27)',
];

function computeSubjectGrade(marks: number, maxMarks: number, passMarks: number): string {
  if (marks < passMarks) return 'F';
  const pct = maxMarks > 0 ? (marks / maxMarks) * 100 : 0;
  if (pct >= 90) return 'A1';
  if (pct >= 80) return 'A2';
  if (pct >= 70) return 'B1';
  if (pct >= 60) return 'B2';
  if (pct >= 50) return 'C';
  if (pct >= 33) return 'D';
  return 'F';
}

function computePreviewTotals(subjects: SubjectMark[]) {
  let total = 0;
  let max = 0;
  let failedAny = false;
  for (const s of subjects) {
    const m = Math.max(0, Number(s.marks) || 0);
    const mx = Math.max(1, Number(s.max_marks) || 100);
    const pm = s.pass_marks !== undefined ? Number(s.pass_marks) : Math.ceil(mx * 0.33);
    total += m;
    max += mx;
    if (m < pm) failedAny = true;
  }
  const pct = max > 0 ? (total / max) * 100 : 0;
  const status: 'PASS' | 'FAIL' = failedAny || pct < 33 ? 'FAIL' : 'PASS';
  const grade =
    status === 'FAIL'
      ? 'F'
      : pct >= 90
      ? 'A1'
      : pct >= 80
      ? 'A2'
      : pct >= 70
      ? 'B1'
      : pct >= 60
      ? 'B2'
      : pct >= 50
      ? 'C'
      : 'D';
  return { total, max, percentage: `${pct.toFixed(2)}%`, grade, status };
}

export const ResultsTab: React.FC<ResultsTabProps> = ({ user, lang, logoUrl }) => {
  const t = createTranslator(lang);
  const isStaff = user.role === 'super_owner' || user.role === 'admin';

  const [viewMode, setViewMode] = useState<'checker' | 'manage'>(isStaff ? 'manage' : 'checker');

  // Student Result Checker state
  const [checkClass, setCheckClass] = useState<'Class 9' | 'Class 10'>(
    user.student?.class_level === 9 ? 'Class 9' : 'Class 10'
  );
  const [availableExams, setAvailableExams] = useState<string[]>([]);
  const [checkExam, setCheckExam] = useState<string>('');
  const [checkRoll, setCheckRoll] = useState<string>(user.student?.roll_number || '');
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [foundResult, setFoundResult] = useState<ExamResult | null>(null);

  // Staff Manage Results state
  const [allResults, setAllResults] = useState<ExamResult[]>([]);
  const [loadingResults, setLoadingResults] = useState(false);
  const [filterClass, setFilterClass] = useState<'all' | 'Class 9' | 'Class 10'>('all');
  const [filterExam, setFilterExam] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add/Edit Result Modal
  const [showEditorModal, setShowEditorModal] = useState(false);
  const [editingResult, setEditingResult] = useState<ExamResult | null>(null);
  const [formClass, setFormClass] = useState<'Class 9' | 'Class 10'>('Class 10');
  const [formExam, setFormExam] = useState<string>(EXAM_PRESETS[0]);
  const [formRoll, setFormRoll] = useState('');
  const [formStudentName, setFormStudentName] = useState('');
  const [formSubjects, setFormSubjects] = useState<SubjectMark[]>(
    DEFAULT_SUBJECT_TEMPLATES.map((s) => ({ ...s }))
  );
  const [formNotify, setFormNotify] = useState(false);
  const [savingForm, setSavingForm] = useState(false);

  // Bulk Upload Modal (CSV / JSON)
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkFormat, setBulkFormat] = useState<'csv' | 'json'>('csv');
  const [bulkClass, setBulkClass] = useState<'Class 9' | 'Class 10'>('Class 10');
  const [bulkExam, setBulkExam] = useState<string>(EXAM_PRESETS[0]);
  const [bulkText, setBulkText] = useState('');
  const [bulkNotify, setBulkNotify] = useState(true);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  const loadExamsForClass = useCallback(async (cls: 'Class 9' | 'Class 10') => {
    try {
      const res = await apiRequest<{ exams: string[] }>(
        `/api/results/exams?class_name=${encodeURIComponent(cls)}`
      );
      setAvailableExams(res.exams);
      setCheckExam((prev) => (prev && res.exams.includes(prev) ? prev : res.exams[0] || ''));
    } catch {
      setAvailableExams([]);
    }
  }, []);

  const loadAllResults = useCallback(async () => {
    if (!isStaff) return;
    setLoadingResults(true);
    try {
      const res = await apiRequest<{ results: ExamResult[] }>('/api/results');
      setAllResults(res.results);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load results');
    } finally {
      setLoadingResults(false);
    }
  }, [isStaff]);

  useEffect(() => {
    loadExamsForClass(checkClass);
  }, [checkClass, loadExamsForClass]);

  useEffect(() => {
    if (isStaff) {
      loadAllResults();
    }
  }, [isStaff, loadAllResults]);

  const handleCheckResult = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckError(null);
    setFoundResult(null);

    const examToQuery = checkExam.trim();
    const rollToQuery = checkRoll.trim();
    if (!examToQuery || !rollToQuery) {
      setCheckError(
        lang === 'or'
          ? 'ଦୟାକରି ପରୀକ୍ଷା ନାମ ବାଛନ୍ତୁ ଏବଂ ରୋଲ୍ ନମ୍ବର ଲେଖନ୍ତୁ।'
          : 'Please select an Exam Name and enter your Roll Number.'
      );
      return;
    }

    setChecking(true);
    try {
      const params = new URLSearchParams({
        class_name: checkClass,
        exam_name: examToQuery,
        roll_no: rollToQuery,
      });
      const res = await apiRequest<{ result: ExamResult }>(`/api/results/check?${params.toString()}`);
      setFoundResult(res.result);
    } catch (err) {
      setCheckError(
        err instanceof Error
          ? err.message
          : lang === 'or'
          ? 'ଏହି ରୋଲ୍ ନମ୍ବର ପାଇଁ କୌଣସି ଫଳାଫଳ ମିଳିଲା ନାହିଁ।'
          : 'No marksheet found for the entered details.'
      );
    } finally {
      setChecking(false);
    }
  };

  const openAddModal = () => {
    setEditingResult(null);
    setFormClass('Class 10');
    setFormExam(EXAM_PRESETS[0]);
    setFormRoll('');
    setFormStudentName('');
    setFormSubjects(DEFAULT_SUBJECT_TEMPLATES.map((s) => ({ ...s })));
    setFormNotify(false);
    setErrorMsg(null);
    setShowEditorModal(true);
  };

  const openEditModal = (rec: ExamResult) => {
    setEditingResult(rec);
    setFormClass(rec.class_name === 'Class 9' ? 'Class 9' : 'Class 10');
    setFormExam(rec.exam_name);
    setFormRoll(rec.roll_no);
    setFormStudentName(rec.student_name);
    setFormSubjects(
      rec.subjects.length > 0
        ? rec.subjects.map((s) => ({
            name: s.name,
            marks: s.marks,
            max_marks: s.max_marks,
            pass_marks: s.pass_marks ?? Math.ceil(s.max_marks * 0.33),
          }))
        : DEFAULT_SUBJECT_TEMPLATES.map((s) => ({ ...s }))
    );
    setFormNotify(false);
    setErrorMsg(null);
    setShowEditorModal(true);
  };

  const handleSaveResult = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingForm(true);
    setErrorMsg(null);
    setFeedback(null);

    const cleanedSubjects = formSubjects
      .map((s) => ({
        name: s.name.trim(),
        marks: Number(s.marks),
        max_marks: Number(s.max_marks) || 100,
        pass_marks: s.pass_marks !== undefined ? Number(s.pass_marks) : Math.ceil((Number(s.max_marks) || 100) * 0.33),
      }))
      .filter((s) => s.name.length > 0);

    try {
      if (editingResult) {
        await apiRequest(`/api/results/${editingResult.id}`, {
          method: 'PUT',
          body: {
            class_name: formClass,
            exam_name: formExam.trim(),
            roll_no: formRoll.trim(),
            student_name: formStudentName.trim(),
            subjects: cleanedSubjects,
          },
        });
        setFeedback(`Updated marksheet for ${formStudentName.trim()} (Roll ${formRoll.trim()}).`);
      } else {
        await apiRequest('/api/results', {
          method: 'POST',
          body: {
            class_name: formClass,
            exam_name: formExam.trim(),
            roll_no: formRoll.trim(),
            student_name: formStudentName.trim(),
            subjects: cleanedSubjects,
            notify_students: formNotify,
          },
        });
        setFeedback(`Published marksheet for ${formStudentName.trim()} (Roll ${formRoll.trim()}).`);
      }

      setShowEditorModal(false);
      await Promise.all([loadAllResults(), loadExamsForClass(checkClass)]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save result');
    } finally {
      setSavingForm(false);
    }
  };

  const handleDeleteResult = async (rec: ExamResult) => {
    try {
      await apiRequest(`/api/results/${rec.id}`, { method: 'DELETE' });
      setFeedback(`Deleted marksheet for ${rec.student_name} (Roll ${rec.roll_no}).`);
      if (foundResult?.id === rec.id) setFoundResult(null);
      await Promise.all([loadAllResults(), loadExamsForClass(checkClass)]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleBulkFileRead = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    setBulkText(text);
    if (file.name.toLowerCase().endsWith('.json')) {
      setBulkFormat('json');
    } else {
      setBulkFormat('csv');
    }
  };

  const handleDownloadSampleCsv = () => {
    const sample = [
      'roll_no,student_name,class_name,exam_name,MIL Odia,English,Mathematics,Physical Science,Life Science,History & Political Science,Geography,Sanskrit',
      `102,Priya Mohanty,${bulkClass},${bulkExam},86,84,91,88,85,82,80,89`,
      `103,Rohan Sahoo,${bulkClass},${bulkExam},74,78,82,76,79,72,75,81`,
    ].join('\n');
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'lnks-results-sample.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBulkBusy(true);
    setBulkError(null);
    setFeedback(null);

    try {
      if (bulkFormat === 'json') {
        const parsed = JSON.parse(bulkText);
        const resultsArray = Array.isArray(parsed) ? parsed : parsed?.results;
        if (!Array.isArray(resultsArray)) {
          throw new Error('JSON must be an array of result objects (or { "results": [...] }).');
        }
        const res = await apiRequest<{ imported: number; skipped: number }>('/api/results/bulk', {
          method: 'POST',
          body: {
            class_name: bulkClass,
            exam_name: bulkExam.trim(),
            results: resultsArray,
            notify_students: bulkNotify,
          },
        });
        setFeedback(`Bulk import complete: ${res.imported} marksheet(s) saved (${res.skipped} skipped).`);
      } else {
        const res = await apiRequest<{ imported: number; skipped: number }>('/api/results/bulk', {
          method: 'POST',
          body: {
            class_name: bulkClass,
            exam_name: bulkExam.trim(),
            csv: bulkText,
            notify_students: bulkNotify,
          },
        });
        setFeedback(`Bulk CSV import complete: ${res.imported} marksheet(s) saved (${res.skipped} skipped).`);
      }
      setShowBulkModal(false);
      setBulkText('');
      await Promise.all([loadAllResults(), loadExamsForClass(checkClass)]);
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Bulk upload failed');
    } finally {
      setBulkBusy(false);
    }
  };

  const staffExamOptions = useMemo(() => {
    return Array.from(new Set(allResults.map((r) => r.exam_name))).sort();
  }, [allResults]);

  const filteredStaffResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allResults.filter((r) => {
      if (filterClass !== 'all' && r.class_name !== filterClass) return false;
      if (filterExam !== 'all' && r.exam_name !== filterExam) return false;
      if (
        q &&
        !r.student_name.toLowerCase().includes(q) &&
        !r.roll_no.toLowerCase().includes(q) &&
        !r.exam_name.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allResults, filterClass, filterExam, searchQuery]);

  const livePreview = useMemo(() => computePreviewTotals(formSubjects), [formSubjects]);

  return (
    <div className="space-y-6">
      {/* Page Header (Hidden on Print) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {isStaff && viewMode === 'manage' ? t('manageResults') : t('checkExamResult')}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {lang === 'or'
              ? 'ନବମ ଓ ଦଶମ ଶ୍ରେଣୀ ପରୀକ୍ଷା ଫଳ ଯାଞ୍ଚ ଓ ଅଫିସିଆଲ୍ ଡିଜିଟାଲ୍ ମାର୍କସିଟ୍ ପ୍ରିଣ୍ଟ୍ କରନ୍ତୁ।'
              : 'Official L.N.K.S High School Class 9 & Class 10 Exam Results & Printable Digital Marksheets.'}
          </p>
        </div>

        {isStaff && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-slate-200/80 p-1">
              <button
                type="button"
                onClick={() => setViewMode('manage')}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'manage' ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                }`}
              >
                {t('manageResults')}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('checker')}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'checker' ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                }`}
              >
                {t('checkExamResult')}
              </button>
            </div>
          </div>
        )}
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-900 flex items-center justify-between gap-3 no-print">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && !showEditorModal && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800 no-print">
          {errorMsg}
        </div>
      )}

      {/* ===================================================================== */}
      {/* STUDENT RESULT CHECKER + OFFICIAL PRINTABLE MARKSHEET                 */}
      {/* ===================================================================== */}
      {viewMode === 'checker' && (
        <div className="space-y-6">
          {/* Search Form (Hidden on Print) */}
          <form
            onSubmit={handleCheckResult}
            className="rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-4 no-print"
          >
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              {/* Class Selector */}
              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('selectClass')}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['Class 9', 'Class 10'] as const).map((cls) => (
                    <button
                      key={cls}
                      type="button"
                      onClick={() => {
                        setCheckClass(cls);
                        setFoundResult(null);
                        setCheckError(null);
                      }}
                      className={`min-h-[44px] rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                        checkClass === cls
                          ? 'bg-blue-900 border-blue-900 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {cls === 'Class 9' ? t('class9') : t('class10')}
                    </button>
                  ))}
                </div>
              </div>

              {/* Exam Name */}
              <div className="md:col-span-4">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {lang === 'or' ? 'ପରୀକ୍ଷାର ନାମ' : 'Examination Name'}
                </label>
                {availableExams.length > 0 ? (
                  <select
                    value={checkExam}
                    onChange={(e) => setCheckExam(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-800/20 focus:border-blue-800"
                  >
                    {availableExams.map((ex) => (
                      <option key={ex} value={ex}>
                        {ex}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={checkExam}
                    onChange={(e) => setCheckExam(e.target.value)}
                    placeholder="Half-Yearly Examination 2026-27"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-800/20 focus:border-blue-800"
                  />
                )}
              </div>

              {/* Roll Number */}
              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('rollNumber')}
                </label>
                <input
                  type="text"
                  required
                  value={checkRoll}
                  onChange={(e) => setCheckRoll(e.target.value)}
                  placeholder={checkClass === 'Class 9' ? 'e.g. 901' : 'e.g. 101'}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm font-mono-num text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-800/20 focus:border-blue-800"
                />
              </div>

              {/* Submit Button */}
              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={checking}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                  <span>{checking ? t('loading') : lang === 'or' ? 'ଫଳ ଦେଖନ୍ତୁ' : 'View Result'}</span>
                </button>
              </div>
            </div>

            {checkError && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
                {checkError}
              </div>
            )}
          </form>

          {/* Official Printable L.N.K.S High School Digital Marksheet */}
          {foundResult && (
            <div className="space-y-4">
              {/* Action bar above marksheet (Hidden on Print) */}
              <div className="flex flex-wrap items-center justify-between gap-3 no-print">
                <p className="text-xs font-medium text-slate-500">
                  {lang === 'or'
                    ? 'ପ୍ରିଣ୍ଟ୍ କିମ୍ବା PDF ଭାବରେ ସେଭ୍ କରିବାକୁ ତଳ ବଟନ୍ କ୍ଲିକ୍ କରନ୍ତୁ।'
                    : 'Use the button to print or save this official marksheet as an A4 PDF.'}
                </p>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 inline-flex items-center gap-2 shadow-xs cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>{t('printMarksheet')}</span>
                </button>
              </div>

              {/* MARKSHEET DOCUMENT */}
              <article className="print-marksheet print-card mx-auto max-w-3xl rounded-2xl bg-white border-2 border-blue-950/80 shadow-sm overflow-hidden">
                {/* Official School Header */}
                <div className="bg-blue-950 text-white px-6 py-5 sm:px-8 sm:py-6 border-b-4 border-amber-400">
                  <div className="flex items-center justify-between gap-4">
                    <img
                      src={logoUrl}
                      alt="L.N.K.S High School Crest"
                      referrerPolicy="no-referrer"
                      className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover border-2 border-amber-400 bg-white shrink-0"
                    />
                    <div className="flex-1 text-center">
                      <p className="text-[11px] uppercase tracking-[0.2em] text-amber-300 font-semibold">
                        Board of Secondary Education · Odisha Curriculum
                      </p>
                      <h2 className="mt-1 font-display text-xl sm:text-2xl font-bold tracking-wide text-white">
                        L.N.K.S HIGH SCHOOL
                      </h2>
                      <p className="text-xs sm:text-sm text-blue-100 mt-0.5">
                        ଏଲ୍.ଏନ୍.କେ.ଏସ୍ ଉଚ୍ଚ ବିଦ୍ୟାଳୟ · Statement of Marks
                      </p>
                      <div className="mt-2 inline-block px-3 py-1 rounded-md bg-white/10 border border-white/20 text-xs font-semibold text-amber-200">
                        {foundResult.exam_name}
                      </div>
                    </div>
                    <div className="hidden sm:flex w-16 h-16 rounded-2xl border border-white/20 bg-white/5 flex-col items-center justify-center shrink-0">
                      <GraduationCap className="w-6 h-6 text-amber-300" />
                      <span className="text-[10px] font-mono-num text-blue-100 mt-0.5">
                        {foundResult.class_name}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Student Information Strip */}
                <div className="px-6 py-4 sm:px-8 bg-slate-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                      Student Name
                    </p>
                    <p className="mt-0.5 font-display font-bold text-slate-900">
                      {foundResult.student_name}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                      Roll Number
                    </p>
                    <p className="mt-0.5 font-mono-num font-bold text-blue-950">
                      {foundResult.roll_no}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                      Class
                    </p>
                    <p className="mt-0.5 font-semibold text-slate-900">{foundResult.class_name}</p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                      Result Status
                    </p>
                    <p
                      className={`mt-0.5 font-bold inline-flex items-center gap-1 ${
                        foundResult.status === 'PASS' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {foundResult.status === 'PASS' ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : (
                        <XCircle className="w-4 h-4" />
                      )}
                      <span>{foundResult.status}</span>
                    </p>
                  </div>
                </div>

                {/* Subject-wise Marks Table */}
                <div className="px-6 py-5 sm:px-8">
                  <div className="overflow-x-auto rounded-xl border border-slate-300">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr className="bg-blue-950/5 text-slate-800 border-b border-slate-300">
                          <th className="py-2.5 px-3 text-left text-xs font-bold uppercase tracking-wider w-10">
                            #
                          </th>
                          <th className="py-2.5 px-3 text-left text-xs font-bold uppercase tracking-wider">
                            Subject
                          </th>
                          <th className="py-2.5 px-3 text-right text-xs font-bold uppercase tracking-wider">
                            Full Marks
                          </th>
                          <th className="py-2.5 px-3 text-right text-xs font-bold uppercase tracking-wider">
                            Pass Marks
                          </th>
                          <th className="py-2.5 px-3 text-right text-xs font-bold uppercase tracking-wider">
                            Marks Obtained
                          </th>
                          <th className="py-2.5 px-3 text-center text-xs font-bold uppercase tracking-wider">
                            Grade
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {foundResult.subjects.map((sub, idx) => {
                          const passMarks = sub.pass_marks ?? Math.ceil(sub.max_marks * 0.33);
                          const subGrade = computeSubjectGrade(sub.marks, sub.max_marks, passMarks);
                          const isSubFail = sub.marks < passMarks;
                          return (
                            <tr key={`${sub.name}-${idx}`} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-3 font-mono-num text-xs text-slate-500">
                                {idx + 1}
                              </td>
                              <td className="py-2.5 px-3 font-medium text-slate-900">{sub.name}</td>
                              <td className="py-2.5 px-3 text-right font-mono-num text-slate-700">
                                {sub.max_marks}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono-num text-slate-500">
                                {passMarks}
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right font-mono-num font-bold ${
                                  isSubFail ? 'text-red-700' : 'text-slate-950'
                                }`}
                              >
                                {sub.marks}
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <span
                                  className={`inline-block min-w-[32px] px-2 py-0.5 rounded text-xs font-bold ${
                                    isSubFail
                                      ? 'bg-red-100 text-red-800'
                                      : 'bg-blue-50 text-blue-900'
                                  }`}
                                >
                                  {subGrade}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-950">
                          <td colSpan={2} className="py-3 px-3 text-right uppercase text-xs tracking-wider">
                            Grand Total
                          </td>
                          <td className="py-3 px-3 text-right font-mono-num">{foundResult.max_marks}</td>
                          <td className="py-3 px-3 text-right font-mono-num text-slate-500">—</td>
                          <td className="py-3 px-3 text-right font-mono-num text-blue-950 text-base">
                            {foundResult.total_marks}
                          </td>
                          <td className="py-3 px-3 text-center font-mono-num text-blue-950">
                            {foundResult.grade}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>

                  {/* Performance Summary Strip */}
                  <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                      <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                        Total Marks
                      </p>
                      <p className="mt-0.5 font-mono-num text-lg font-bold text-slate-900">
                        {foundResult.total_marks} / {foundResult.max_marks}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                      <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                        Percentage
                      </p>
                      <p className="mt-0.5 font-mono-num text-lg font-bold text-blue-950">
                        {foundResult.percentage}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                      <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                        Overall Grade
                      </p>
                      <p className="mt-0.5 font-mono-num text-lg font-bold text-slate-900">
                        {foundResult.grade}
                      </p>
                    </div>
                    <div
                      className={`rounded-xl border px-3.5 py-2.5 ${
                        foundResult.status === 'PASS'
                          ? 'border-emerald-200 bg-emerald-50'
                          : 'border-red-200 bg-red-50'
                      }`}
                    >
                      <p className="text-[11px] uppercase tracking-wider text-slate-600 font-semibold">
                        Final Result
                      </p>
                      <p
                        className={`mt-0.5 text-lg font-bold ${
                          foundResult.status === 'PASS' ? 'text-emerald-800' : 'text-red-800'
                        }`}
                      >
                        {foundResult.status === 'PASS' ? 'PASSED' : 'NEEDS IMPROVEMENT'}
                      </p>
                    </div>
                  </div>

                  {/* Signatures & Verification Footer */}
                  <div className="mt-8 pt-6 border-t border-dashed border-slate-300 grid grid-cols-3 gap-4 text-center text-xs text-slate-600">
                    <div>
                      <div className="h-8" />
                      <div className="border-t border-slate-400 pt-1.5 font-semibold text-slate-800">
                        Class Teacher
                      </div>
                    </div>
                    <div>
                      <div className="h-8" />
                      <div className="border-t border-slate-400 pt-1.5 font-semibold text-slate-800">
                        Controller of Exams
                      </div>
                    </div>
                    <div>
                      <div className="h-8" />
                      <div className="border-t border-slate-400 pt-1.5 font-semibold text-slate-800">
                        Headmaster, L.N.K.S High School
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 border-t border-slate-100 pt-3">
                    <span>
                      Published on: <strong className="font-mono-num">{formatShortDate(foundResult.created_at)}</strong>
                    </span>
                    <span>Digitally Verified · L.N.K.S High School Student Portal</span>
                  </div>
                </div>
              </article>
            </div>
          )}

          {!foundResult && !checking && !checkError && (
            <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center no-print">
              <Award className="w-10 h-10 text-blue-900/60 mx-auto" />
              <h3 className="mt-3 font-display text-base font-bold text-slate-900">
                {lang === 'or' ? 'ଆପଣଙ୍କ ଡିଜିଟାଲ୍ ମାର୍କସିଟ୍ ଦେଖନ୍ତୁ' : 'Check Your Official Digital Marksheet'}
              </h3>
              <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
                {lang === 'or'
                  ? 'ଉପରେ ଥିବା ଶ୍ରେଣୀ (Class 9 କିମ୍ବା Class 10), ପରୀକ୍ଷା ନାମ ବାଛନ୍ତୁ ଏବଂ ଆପଣଙ୍କ ରୋଲ୍ ନମ୍ବର ଦେଇ ଫଳାଫଳ ଦେଖନ୍ତୁ।'
                  : 'Select your Class (Class 9 or Class 10), pick the Examination, and enter your Roll Number to view and print your marksheet.'}
              </p>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* ADMIN / OWNER: MANAGE RESULTS PANEL                                   */}
      {/* ===================================================================== */}
      {isStaff && viewMode === 'manage' && (
        <div className="space-y-4 no-print">
          {/* Toolbar */}
          <div className="rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={lang === 'or' ? 'ରୋଲ୍ ନଂ କିମ୍ବା ନାମ ଖୋଜନ୍ତୁ...' : 'Search by Roll No, Name, Exam...'}
                  className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-800/20 focus:border-blue-800"
                />
              </div>

              <select
                value={filterClass}
                onChange={(e) => setFilterClass(e.target.value as 'all' | 'Class 9' | 'Class 10')}
                className="min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800"
              >
                <option value="all">{t('allClasses')}</option>
                <option value="Class 9">{t('class9')}</option>
                <option value="Class 10">{t('class10')}</option>
              </select>

              <select
                value={filterExam}
                onChange={(e) => setFilterExam(e.target.value)}
                className="min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 max-w-[220px]"
              >
                <option value="all">{lang === 'or' ? 'ସମସ୍ତ ପରୀକ୍ଷା' : 'All Exams'}</option>
                {staffExamOptions.map((ex) => (
                  <option key={ex} value={ex}>
                    {ex}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setBulkError(null);
                  setShowBulkModal(true);
                }}
                className="min-h-[42px] px-3.5 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 text-blue-900" />
                <span>{lang === 'or' ? 'CSV / JSON ଅପଲୋଡ୍' : 'Bulk Upload (CSV/JSON)'}</span>
              </button>
              <button
                type="button"
                onClick={openAddModal}
                className="min-h-[42px] px-4 rounded-xl bg-blue-900 text-white text-xs font-semibold hover:bg-blue-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{lang === 'or' ? 'ନୂଆ ଫଳାଫଳ ଯୋଡ଼ନ୍ତୁ' : 'Add Result'}</span>
              </button>
            </div>
          </div>

          {/* Results Table */}
          <div className="rounded-2xl bg-white border border-slate-200 overflow-hidden">
            {loadingResults ? (
              <div className="p-10 text-center text-sm text-slate-500">{t('loading')}</div>
            ) : filteredStaffResults.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                {lang === 'or'
                  ? 'କୌଣସି ପରୀକ୍ଷା ଫଳ ମିଳିଲା ନାହିଁ। ନୂଆ ଫଳାଫଳ ଯୋଡ଼ନ୍ତୁ କିମ୍ବା CSV ଅପଲୋଡ୍ କରନ୍ତୁ।'
                  : 'No student results found. Add a student marksheet or bulk-upload via CSV/JSON.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Roll No</th>
                      <th className="py-3 px-4">Student Name</th>
                      <th className="py-3 px-4">Class</th>
                      <th className="py-3 px-4">Exam</th>
                      <th className="py-3 px-4 text-right">Marks</th>
                      <th className="py-3 px-4 text-right">% / Grade</th>
                      <th className="py-3 px-4 text-center">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStaffResults.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono-num font-bold text-blue-950">{rec.roll_no}</td>
                        <td className="py-3 px-4 font-semibold text-slate-900">{rec.student_name}</td>
                        <td className="py-3 px-4 text-slate-700 whitespace-nowrap">{rec.class_name}</td>
                        <td className="py-3 px-4 text-slate-600 max-w-[200px] truncate">{rec.exam_name}</td>
                        <td className="py-3 px-4 text-right font-mono-num text-slate-900 whitespace-nowrap">
                          {rec.total_marks} / {rec.max_marks}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num whitespace-nowrap">
                          <span className="font-semibold text-slate-900">{rec.percentage}</span>{' '}
                          <span className="text-xs font-bold text-blue-900">({rec.grade})</span>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-xs font-bold ${
                              rec.status === 'PASS'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {rec.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setFoundResult(rec);
                                setCheckClass(rec.class_name === 'Class 9' ? 'Class 9' : 'Class 10');
                                setCheckExam(rec.exam_name);
                                setCheckRoll(rec.roll_no);
                                setViewMode('checker');
                              }}
                              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-blue-50 hover:text-blue-900 cursor-pointer"
                              title="View & Print Marksheet"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(rec)}
                              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-amber-50 hover:text-amber-700 cursor-pointer"
                              title={t('edit')}
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteResult(rec)}
                              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                              title={t('delete')}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* ADD / EDIT RESULT MODAL (OWNER & ADMIN ONLY)                          */}
      {/* ===================================================================== */}
      {isStaff && showEditorModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm no-print"
          onClick={() => setShowEditorModal(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-slate-200 p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {editingResult ? 'Edit Student Result' : 'Add Student Exam Result'}
              </h3>
              <button
                type="button"
                onClick={() => setShowEditorModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="mt-4 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-800">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSaveResult} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Class</label>
                  <select
                    value={formClass}
                    onChange={(e) => setFormClass(e.target.value as 'Class 9' | 'Class 10')}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                  >
                    <option value="Class 9">Class 9</option>
                    <option value="Class 10">Class 10</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Exam Name</label>
                  <input
                    type="text"
                    required
                    list="lnks-exam-presets"
                    value={formExam}
                    onChange={(e) => setFormExam(e.target.value)}
                    placeholder="Half-Yearly Examination 2026-27"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                  />
                  <datalist id="lnks-exam-presets">
                    {EXAM_PRESETS.map((ex) => (
                      <option key={ex} value={ex} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Roll Number</label>
                  <input
                    type="text"
                    required
                    value={formRoll}
                    onChange={(e) => setFormRoll(e.target.value)}
                    placeholder="e.g. 101"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm font-mono-num text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Student Full Name</label>
                  <input
                    type="text"
                    required
                    value={formStudentName}
                    onChange={(e) => setFormStudentName(e.target.value)}
                    placeholder="e.g. Aarav Kumar Nayak"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                  />
                </div>
              </div>

              {/* Subject-wise Marks */}
              <div className="pt-2">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    Subject-wise Marks
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setFormSubjects((prev) => [
                        ...prev,
                        { name: '', marks: 0, max_marks: 100, pass_marks: 33 },
                      ])
                    }
                    className="text-xs font-semibold text-blue-900 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Subject
                  </button>
                </div>

                <div className="space-y-2">
                  {formSubjects.map((sub, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        required
                        value={sub.name}
                        onChange={(e) =>
                          setFormSubjects((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item))
                          )
                        }
                        placeholder="Subject Name"
                        className="col-span-5 min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                      />
                      <input
                        type="number"
                        required
                        min={0}
                        max={sub.max_marks}
                        value={sub.marks}
                        onChange={(e) =>
                          setFormSubjects((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, marks: Number(e.target.value) } : item
                            )
                          )
                        }
                        placeholder="Marks"
                        className="col-span-3 min-h-[40px] px-2.5 rounded-lg border border-slate-300 text-xs font-mono-num text-slate-900"
                      />
                      <input
                        type="number"
                        required
                        min={1}
                        max={500}
                        value={sub.max_marks}
                        onChange={(e) =>
                          setFormSubjects((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? {
                                    ...item,
                                    max_marks: Number(e.target.value) || 100,
                                    pass_marks: Math.ceil((Number(e.target.value) || 100) * 0.33),
                                  }
                                : item
                            )
                          )
                        }
                        placeholder="Max"
                        className="col-span-3 min-h-[40px] px-2.5 rounded-lg border border-slate-300 text-xs font-mono-num text-slate-600"
                      />
                      <button
                        type="button"
                        disabled={formSubjects.length <= 1}
                        onClick={() =>
                          setFormSubjects((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="col-span-1 min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                        aria-label="Remove subject"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Auto-Calculated Live Summary */}
              <div className="rounded-xl bg-blue-50/70 border border-blue-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <span className="text-slate-600">Auto-Calculated:</span>{' '}
                  <strong className="font-mono-num text-slate-950">
                    {livePreview.total} / {livePreview.max}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-600">Percentage:</span>{' '}
                  <strong className="font-mono-num text-blue-950">{livePreview.percentage}</strong>
                </div>
                <div>
                  <span className="text-slate-600">Grade:</span>{' '}
                  <strong className="font-mono-num text-slate-950">{livePreview.grade}</strong>
                </div>
                <div>
                  <span
                    className={`px-2 py-0.5 rounded font-bold ${
                      livePreview.status === 'PASS'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-red-100 text-red-800'
                    }`}
                  >
                    {livePreview.status}
                  </span>
                </div>
              </div>

              {!editingResult && (
                <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formNotify}
                    onChange={(e) => setFormNotify(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-900"
                  />
                  <span>Send Web Push Notification alert to subscribed students</span>
                </label>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowEditorModal(false)}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingForm}
                  className="min-h-[42px] px-5 rounded-xl bg-blue-900 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
                >
                  {savingForm ? t('loading') : t('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* BULK UPLOAD RESULTS MODAL (CSV / JSON)                                */}
      {/* ===================================================================== */}
      {isStaff && showBulkModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm no-print"
          onClick={() => setShowBulkModal(false)}
        >
          <div
            className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-slate-200 p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <h3 className="font-display text-lg font-bold text-slate-900">
                Bulk Upload Exam Results (CSV / JSON)
              </h3>
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {bulkError && (
              <div className="mt-4 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-800">
                {bulkError}
              </div>
            )}

            <form onSubmit={handleBulkSubmit} className="mt-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setBulkFormat('csv')}
                    className={`px-3.5 py-1.5 rounded-lg cursor-pointer ${
                      bulkFormat === 'csv' ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    CSV Format
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkFormat('json')}
                    className={`px-3.5 py-1.5 rounded-lg cursor-pointer ${
                      bulkFormat === 'json' ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    JSON Format
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleDownloadSampleCsv}
                  className="text-xs font-semibold text-blue-900 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Sample CSV</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Default Class (if omitted in file)
                  </label>
                  <select
                    value={bulkClass}
                    onChange={(e) => setBulkClass(e.target.value as 'Class 9' | 'Class 10')}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 bg-white text-sm"
                  >
                    <option value="Class 9">Class 9</option>
                    <option value="Class 10">Class 10</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Default Exam Name
                  </label>
                  <input
                    type="text"
                    required
                    value={bulkExam}
                    onChange={(e) => setBulkExam(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Upload .csv or .json file
                </label>
                <input
                  type="file"
                  accept=".csv,.json,text/csv,application/json"
                  onChange={(e) => handleBulkFileRead(e.target.files?.[0] || null)}
                  className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Or paste {bulkFormat.toUpperCase()} content directly
                </label>
                <textarea
                  required
                  rows={7}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={
                    bulkFormat === 'csv'
                      ? 'roll_no,student_name,MIL Odia,English,Mathematics,Physical Science,Life Science\n102,Priya Mohanty,86,84,91,88,85'
                      : '[{"roll_no":"102","student_name":"Priya Mohanty","subjects":[{"name":"Mathematics","marks":91,"max_marks":100}]}]'
                  }
                  className="w-full p-3 rounded-xl border border-slate-300 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-800/20 focus:border-blue-800"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bulkNotify}
                  onChange={(e) => setBulkNotify(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-900"
                />
                <span>Send Web Push Notification to students after publishing</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowBulkModal(false)}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={bulkBusy || !bulkText.trim()}
                  className="min-h-[42px] px-5 rounded-xl bg-blue-900 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>{bulkBusy ? t('loading') : 'Import & Publish'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
