import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderUp,
  GraduationCap,
  HelpCircle,
  Layers,
  Lock,
  RotateCcw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { WebSubscriptionBridge } from '../../components/common/WebSubscriptionBridge';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  AiProbeResponse,
  buildAiConfig,
  exportFlashcards,
  exportQuizPdf,
  FlashcardItem,
  importWebStudyDeck,
  PreferAiProvider,
  prepareWebBridgePrompt,
  probeAiProvider,
  QuizQuestionItem,
  startStudyDeckJob,
} from '../../lib/intelligenceClient';
import { inspectPdf } from '../../lib/engineClient';
import { useI18n } from '../../lib/i18n';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

export const FlashcardsQuizTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const settings = useAppStore((s) => s.settings);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const { isTr, t } = useI18n();

  const cloudReady =
    settings.aiMode === 'hybrid' &&
    settings.cloudConsentGranted &&
    settings.cloudApiKey.trim().length > 0;

  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [pageRange, setPageRange] = useState('all');
  const [mode, setMode] = useState<'both' | 'flashcards' | 'quiz'>('both');
  const [numFlashcards, setNumFlashcards] = useState(12);
  const [numQuestions, setNumQuestions] = useState(8);
  const [difficulty, setDifficulty] = useState<'beginner' | 'intermediate' | 'advanced'>(
    'intermediate'
  );
  const [preferProvider, setPreferProvider] = useState<PreferAiProvider>('auto');
  const [probe, setProbe] = useState<AiProbeResponse | null>(null);

  const [deckTitle, setDeckTitle] = useState('Study Deck');
  const [flashcards, setFlashcards] = useState<FlashcardItem[]>([]);
  const [quiz, setQuiz] = useState<QuizQuestionItem[]>([]);
  const [activeTab, setActiveTab] = useState<'flashcards' | 'quiz'>('flashcards');

  // Flashcard study state
  const [cardIdx, setCardIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [cardRatings, setCardRatings] = useState<Record<string, 'mastered' | 'review'>>(
    {}
  );
  const [peekPdf, setPeekPdf] = useState(false);

  // Quiz state
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [graded, setGraded] = useState(false);
  const [includeAnswerKey, setIncludeAnswerKey] = useState(true);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!cloudReady && preferProvider === 'cloud') {
      setPreferProvider('auto');
    }
    probeAiProvider(buildAiConfig(settings, preferProvider))
      .then(setProbe)
      .catch(() => {});
  }, [settings, preferProvider, cloudReady]);

  useEffect(() => {
    if (!filePath) {
      setPdfDoc((prev) => {
        prev?.destroy();
        return null;
      });
      setMeta(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      setError(null);
      try {
        const [info, doc] = await Promise.all([
          inspectPdf(filePath),
          loadPdfDocument(filePath),
        ]);
        if (cancelled) {
          doc.destroy();
          return;
        }
        setMeta(info);
        setPdfDoc((prev) => {
          prev?.destroy();
          return doc;
        });
        setCurrentPage(1);
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load PDF.');
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [filePath, setError]);

  const handleGenerate = async () => {
    if (!filePath) return;
    setExportMsg(null);
    const done = await runJob(() =>
      startStudyDeckJob({
        file_path: filePath,
        page_range: pageRange.trim() || 'all',
        mode,
        num_flashcards: numFlashcards,
        num_questions: numQuestions,
        difficulty,
        ai_config: buildAiConfig(settings, preferProvider),
      })
    );

    if (done?.status === 'completed' && done.result) {
      const r = done.result as {
        deck_title?: string;
        flashcards?: FlashcardItem[];
        quiz?: QuizQuestionItem[];
      };
      const fcs = r.flashcards ?? [];
      const qs = r.quiz ?? [];
      setDeckTitle(r.deck_title ?? 'Study Deck');
      setFlashcards(fcs);
      setQuiz(qs);
      setCardIdx(0);
      setFlipped(false);
      setCardRatings({});
      setAnswers({});
      setGraded(false);
      setActiveTab(fcs.length > 0 ? 'flashcards' : 'quiz');
    }
  };

  const handleExportFlashcards = async (fmt: 'apkg' | 'csv' | 'json') => {
    if (flashcards.length === 0 || !window.dmPdfApi) return;
    const stem = meta?.file_name.replace(/\.pdf$/i, '') ?? 'deck';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: `Export Flashcards (.${fmt.toUpperCase()})`,
      defaultPath: `${stem}_flashcards.${fmt}`,
      filters: [{ name: fmt.toUpperCase(), extensions: [fmt] }],
    });
    if (!outPath) return;
    try {
      const res = await exportFlashcards({
        flashcards,
        output_path: outPath,
        export_format: fmt,
        deck_name: deckTitle,
      });
      setExportMsg(`Exported ${res.card_count} card(s) to ${res.output_path}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Flashcard export failed.');
    }
  };

  const handleExportQuizPdf = async () => {
    if (quiz.length === 0 || !window.dmPdfApi) return;
    const stem = meta?.file_name.replace(/\.pdf$/i, '') ?? 'quiz';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Export Printable Practice Quiz PDF',
      defaultPath: `${stem}_quiz.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;
    try {
      const res = await exportQuizPdf({
        quiz,
        output_path: outPath,
        title: `${deckTitle} — Practice Quiz`,
        include_answer_key: includeAnswerKey,
      });
      setExportMsg(`Saved ${res.question_count}-question Quiz PDF to ${res.output_path}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Quiz PDF export failed.');
    }
  };

  const isAnswerCorrect = (q: QuizQuestionItem): boolean => {
    const userAns = (answers[q.id] ?? '').trim().toLowerCase();
    const expected = q.correct_answer.trim().toLowerCase();
    if (!userAns) return false;
    if (q.type === 'short') {
      return expected.includes(userAns) || userAns.includes(expected);
    }
    return userAns === expected;
  };

  const correctCount = graded ? quiz.filter(isAnswerCorrect).length : 0;
  const masteredCount = Object.values(cardRatings).filter((v) => v === 'mastered').length;
  const reviewCount = Object.values(cardRatings).filter((v) => v === 'review').length;
  const currentCard = flashcards[cardIdx];

  return (
    <ToolWorkspaceLayout
      title="PDF to Flashcards & Quiz"
      subtitle="Study with interactive flip-decks, native Anki .apkg export, and graded practice quizzes."
      badgeText="PDF Intelligence"
      headerActions={
        filePath && (
          <div className="flex items-center gap-2">
            {(flashcards.length > 0 || quiz.length > 0) && (
              <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  disabled={flashcards.length === 0}
                  onClick={() => setActiveTab('flashcards')}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold disabled:opacity-40 ${
                    activeTab === 'flashcards'
                      ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isTr ? 'Bilgi Kartları' : 'Flashcards'} ({flashcards.length})
                </button>
                <button
                  type="button"
                  disabled={quiz.length === 0}
                  onClick={() => setActiveTab('quiz')}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold disabled:opacity-40 ${
                    activeTab === 'quiz'
                      ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isTr ? 'Alıştırma Testi' : 'Practice Quiz'} ({quiz.length})
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setFilePath(null);
                setFlashcards([]);
                setQuiz([]);
                setExportMsg(null);
                resetJob();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <FolderUp className="h-3.5 w-3.5" />
              {t('ai.changePdf')}
            </button>
          </div>
        )
      }
      sidebar={
        filePath && (
          <div className="space-y-4">
            {meta && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
                <div className="truncate font-semibold text-slate-800 dark:text-slate-200">
                  {meta.file_name}
                </div>
                <div className="mt-1 flex justify-between text-slate-500">
                  <span>
                    {meta.page_count} {t('ocr.pagesWord')}
                  </span>
                  <span>{formatBytes(meta.file_size_bytes)}</span>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                  {probe?.active_tier === 'cloud' ? (
                    <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                  ) : (
                    <Lock className="h-3.5 w-3.5 text-emerald-600" />
                  )}
                  {probe?.engine_label ?? 'offline-builtin'}
                </span>
                {!cloudReady && (
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    className="text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    {t('ai.settings')}
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {t('ai.study.mode')}
                </label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as typeof mode)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="both">
                    {isTr ? 'Kart + Test' : 'Both Deck + Quiz'}
                  </option>
                  <option value="flashcards">
                    {isTr ? 'Yalnızca Bilgi Kartı' : 'Flashcards Only'}
                  </option>
                  <option value="quiz">{isTr ? 'Yalnızca Test' : 'Quiz Only'}</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {t('ai.study.difficulty')}
                </label>
                <select
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="beginner">{isTr ? 'Başlangıç' : 'Beginner'}</option>
                  <option value="intermediate">{isTr ? 'Orta' : 'Intermediate'}</option>
                  <option value="advanced">{isTr ? 'İleri' : 'Advanced'}</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {t('ai.study.cards')}
                </label>
                <input
                  type="number"
                  min={2}
                  max={40}
                  value={numFlashcards}
                  onChange={(e) => setNumFlashcards(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {t('ai.study.questions')}
                </label>
                <input
                  type="number"
                  min={2}
                  max={30}
                  value={numQuestions}
                  onChange={(e) => setNumQuestions(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {t('ai.pageRange')}
                </label>
                <input
                  type="text"
                  value={pageRange}
                  onChange={(e) => setPageRange(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {t('ai.study.provider')}
                </label>
                <select
                  value={preferProvider}
                  onChange={(e) => setPreferProvider(e.target.value as PreferAiProvider)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="auto">{isTr ? 'Otomatik' : 'Auto'}</option>
                  <option value="offline_builtin">
                    {isTr ? 'Çevrimdışı Yerleşik' : 'Offline Built-in'}
                  </option>
                  <option value="ollama">
                    {isTr ? 'Yerel Ollama' : 'Local Ollama'}
                  </option>
                  <option value="cloud" disabled={!cloudReady}>
                    {isTr ? 'Bulut API' : 'Cloud API'}
                  </option>
                </select>
              </div>
            </div>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleGenerate}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <GraduationCap className="h-4 w-4" />
              {isRunning ? t('ai.study.running') : t('ai.study.run')}
            </button>

            {error && !job && (
              <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
              </p>
            )}
            <JobProgressDrawer
              job={job}
              onCancel={job ? () => cancelActiveJob(job.job_id) : undefined}
            />

            <WebSubscriptionBridge
              disabled={isRunning || !filePath}
              importHint={t('ai.study.webHint')}
              onPreparePrompt={() =>
                prepareWebBridgePrompt({
                  file_path: filePath!,
                  task: 'study_deck',
                  page_range: pageRange.trim() || 'all',
                  mode,
                  num_flashcards: numFlashcards,
                  num_questions: numQuestions,
                  difficulty,
                })
              }
              onImportReply={async (raw) => {
                const imported = await importWebStudyDeck(raw);
                setFlashcards(imported.flashcards);
                setQuiz(imported.quiz);
                setCardIdx(0);
                setFlipped(false);
                setCardRatings({});
                setAnswers({});
                setGraded(false);
                setExportMsg(null);
                setActiveTab(imported.flashcards.length > 0 ? 'flashcards' : 'quiz');
              }}
            />

            {flashcards.length > 0 && (
              <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {t('ai.study.exportCards')}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleExportFlashcards('apkg')}
                    className="rounded-xl bg-indigo-600 px-2 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                  >
                    Anki .APKG
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportFlashcards('csv')}
                    className="rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    .CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportFlashcards('json')}
                    className="rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    .JSON
                  </button>
                </div>
              </div>
            )}

            {quiz.length > 0 && (
              <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
                  <span>{t('ai.study.includeKey')}</span>
                  <input
                    type="checkbox"
                    checked={includeAnswerKey}
                    onChange={(e) => setIncludeAnswerKey(e.target.checked)}
                    className="h-4 w-4 accent-indigo-600"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleExportQuizPdf}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Download className="h-3.5 w-3.5" />
                  {t('ai.study.exportQuiz')}
                </button>
              </div>
            )}

            {exportMsg && (
              <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                {exportMsg}
              </p>
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-2xl">
          <FileDropzone
            title={t('ai.study.dropTitle')}
            subtitle={t('ai.study.dropSub')}
            acceptExtensions={['pdf']}
            onFilesSelected={(paths) => {
              setFilePath(paths[0] ?? null);
              setFlashcards([]);
              setQuiz([]);
              resetJob();
            }}
          />
        </div>
      ) : activeTab === 'flashcards' && flashcards.length > 0 && currentCard ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100">
                <Layers className="h-4 w-4 text-indigo-600" />
                Card {cardIdx + 1} / {flashcards.length}
              </span>
              <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                Mastered: {masteredCount}
              </span>
              <span className="rounded-md bg-amber-50 px-2 py-0.5 font-semibold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                Review: {reviewCount}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setCurrentPage(currentCard.page_number);
                  setPeekPdf((v) => !v);
                }}
                className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-300"
              >
                {peekPdf ? 'Hide Source PDF' : `Peek Source [p. ${currentCard.page_number}]`}
              </button>
            </div>
          </div>

          <div
            className={`grid grid-cols-1 gap-4 ${peekPdf && pdfDoc ? 'xl:grid-cols-2' : ''}`}
          >
            <div className="flex flex-col items-center">
              <button
                type="button"
                onClick={() => setFlipped((f) => !f)}
                className={`flex min-h-[300px] w-full max-w-2xl flex-col items-center justify-center rounded-3xl border-2 p-8 text-center shadow-sm transition-all ${
                  flipped
                    ? 'border-emerald-300 bg-emerald-50/40 dark:border-emerald-900 dark:bg-emerald-950/20'
                    : 'border-indigo-200 bg-white hover:border-indigo-400 dark:border-slate-800 dark:bg-slate-900'
                }`}
              >
                <span className="mb-4 rounded-full bg-indigo-100 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                  {flipped ? 'Answer / Explanation' : `Prompt • ${currentCard.tag}`}
                </span>
                <p className="text-base font-semibold leading-relaxed text-slate-900 dark:text-slate-100">
                  {flipped ? currentCard.back : currentCard.front}
                </p>
                <span className="mt-6 text-[11px] text-slate-400">
                  Click card to flip ({flipped ? 'Front' : 'Back'}) • Source p. {currentCard.page_number}
                </span>
              </button>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={cardIdx === 0}
                  onClick={() => {
                    setCardIdx((i) => i - 1);
                    setFlipped(false);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Prev
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCardRatings((prev) => ({
                      ...prev,
                      [currentCard.id]: 'review',
                    }));
                    if (cardIdx < flashcards.length - 1) {
                      setCardIdx((i) => i + 1);
                      setFlipped(false);
                    }
                  }}
                  className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  Needs Review
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCardRatings((prev) => ({
                      ...prev,
                      [currentCard.id]: 'mastered',
                    }));
                    if (cardIdx < flashcards.length - 1) {
                      setCardIdx((i) => i + 1);
                      setFlipped(false);
                    }
                  }}
                  className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
                >
                  Got It
                </button>
                <button
                  type="button"
                  disabled={cardIdx === flashcards.length - 1}
                  onClick={() => {
                    setCardIdx((i) => i + 1);
                    setFlipped(false);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {peekPdf && pdfDoc && (
              <div className="h-[520px] rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
                <PdfCanvasViewport
                  pdfDoc={pdfDoc}
                  currentPage={currentPage}
                  onPageChange={setCurrentPage}
                />
              </div>
            )}
          </div>
        </div>
      ) : activeTab === 'quiz' && quiz.length > 0 ? (
        <div className="mx-auto max-w-3xl space-y-4">
          <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {deckTitle} — Practice Quiz
              </h2>
              <p className="text-xs text-slate-500">
                {graded
                  ? `Score: ${correctCount} / ${quiz.length} (${Math.round(
                      (correctCount / quiz.length) * 100
                    )}%)`
                  : `${quiz.length} questions (Multiple Choice, True/False & Short Answer)`}
              </p>
            </div>
            <div className="flex gap-2">
              {graded ? (
                <button
                  type="button"
                  onClick={() => {
                    setAnswers({});
                    setGraded(false);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry Quiz
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setGraded(true)}
                  className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  Grade Quiz
                </button>
              )}
            </div>
          </div>

          {quiz.map((q, idx) => {
            const ok = graded ? isAnswerCorrect(q) : null;
            return (
              <div
                key={q.id}
                className={`rounded-2xl border p-4 ${
                  graded
                    ? ok
                      ? 'border-emerald-300 bg-emerald-50/30 dark:border-emerald-900 dark:bg-emerald-950/20'
                      : 'border-rose-300 bg-rose-50/30 dark:border-rose-900 dark:bg-rose-950/20'
                    : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <span className="mr-1.5 text-indigo-600">Q{idx + 1}.</span>
                    {q.question}
                  </div>
                  <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-500 dark:bg-slate-800">
                    {q.type} • p. {q.page_number}
                  </span>
                </div>

                {q.type === 'short' ? (
                  <input
                    type="text"
                    disabled={graded}
                    value={answers[q.id] ?? ''}
                    onChange={(e) =>
                      setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                    }
                    placeholder="Type your answer..."
                    className="mt-3 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                ) : (
                  <div className="mt-3 space-y-1.5">
                    {q.options.map((opt) => {
                      const picked = answers[q.id] === opt;
                      return (
                        <label
                          key={opt}
                          className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-xs transition ${
                            picked
                              ? 'border-indigo-500 bg-indigo-50/70 font-semibold text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200'
                              : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <input
                            type="radio"
                            name={q.id}
                            disabled={graded}
                            checked={picked}
                            onChange={() =>
                              setAnswers((prev) => ({ ...prev, [q.id]: opt }))
                            }
                            className="accent-indigo-600"
                          />
                          <span>{opt}</span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {graded && (
                  <div className="mt-3 flex items-start gap-2 rounded-xl bg-white/80 p-2.5 text-xs dark:bg-slate-950/60">
                    {ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    )}
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        {ok ? 'Correct!' : `Correct answer: ${q.correct_answer}`}
                      </div>
                      {q.explanation && (
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {q.explanation}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : pdfDoc ? (
        <div className="grid h-full min-h-[560px] grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="h-[600px] rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
            <PdfCanvasViewport
              pdfDoc={pdfDoc}
              currentPage={currentPage}
              onPageChange={setCurrentPage}
            />
          </div>
          <div className="flex h-[600px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            <HelpCircle className="mb-3 h-10 w-10 text-indigo-400" />
            Configure card/question count on the right and click &ldquo;Generate Flashcards &amp; Quiz&rdquo; to start studying.
          </div>
        </div>
      ) : null}
    </ToolWorkspaceLayout>
  );
};
