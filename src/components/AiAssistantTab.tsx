import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bot,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
  User,
} from 'lucide-react';
import { formatDateTime } from '../constants';
import { createTranslator } from '../i18n';
import { apiRequest } from '../lib/api';
import { AiStudentMessage, AuthUser, Language, PortalTab } from '../types';

interface AiAssistantTabProps {
  user: AuthUser;
  lang: Language;
  onNavigate: (tab: PortalTab) => void;
}

const SUBJECT_OPTIONS = [
  'General / School Query',
  'Mathematics',
  'Physical Science',
  'Life Science',
  'English Grammar',
  'MIL Odia',
  'Sanskrit',
  'History & Political Science',
  'Geography',
];

const QUICK_PROMPTS_EN = [
  'Explain Pythagoras theorem with a Class 10 board example.',
  'What is the difference between Mitosis and Meiosis?',
  'Explain Ohm’s Law and its formula simply.',
  'Give 5 rules of Active and Passive Voice for Class 10 English.',
];

const QUICK_PROMPTS_OR = [
  'ପାଇଥାଗୋରାସ୍ ଉପପାଦ୍ୟ ସରଳ ଭାଷାରେ ବୁଝାନ୍ତୁ।',
  'ଓମ୍‌ଙ୍କ ନିୟମ (Ohm’s Law) କ’ଣ ଓ ଏହାର ସୂତ୍ର କ’ଣ?',
  'ଆଲୋକ ସଂଶ୍ଳେଷଣ (Photosynthesis) ର ମୁଖ୍ୟ ପର୍ଯ୍ୟାୟ କ’ଣ?',
  'ଦଶମ ଶ୍ରେଣୀ ଇଂରାଜୀ ବ୍ୟାକରଣରେ Tense ର ପ୍ରକାର ବୁଝାନ୍ତୁ।',
];

export const AiAssistantTab: React.FC<AiAssistantTabProps> = ({ user, lang, onNavigate }) => {
  const t = createTranslator(lang);
  const [enabled, setEnabled] = useState(true);
  const [messages, setMessages] = useState<AiStudentMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [subject, setSubject] = useState(SUBJECT_OPTIONS[0]);
  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [cfgRes, msgRes] = await Promise.all([
        apiRequest<{ enabled: boolean }>('/api/ai-assistant/config'),
        apiRequest<{ messages: AiStudentMessage[] }>('/api/ai-assistant/messages'),
      ]);
      setEnabled(cfgRes.enabled);
      setMessages(msgRes.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load AI Study Assistant');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const submitQuestion = async (promptText: string) => {
    const cleanQ = promptText.trim();
    if (!cleanQ || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await apiRequest<{ message: AiStudentMessage }>('/api/ai-assistant/ask', {
        method: 'POST',
        body: {
          question: cleanQ,
          subject: subject === SUBJECT_OPTIONS[0] ? '' : subject,
          lang,
          class_name:
            user.role === 'student' && user.student
              ? `Class ${user.student.class_level}`
              : 'Class 10',
        },
      });
      setMessages((prev) => [res.message, ...prev]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI Study Assistant could not respond.');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const quickPrompts = lang === 'or' ? QUICK_PROMPTS_OR : QUICK_PROMPTS_EN;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {t('aiAssistantTitle')}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {lang === 'or'
              ? 'ନବମ ଓ ଦଶମ ଶ୍ରେଣୀ (BSE ଓଡ଼ିଶା) ଗଣିତ, ବିଜ୍ଞାନ, ଇଂରାଜୀ ବ୍ୟାକରଣ ଓ ବିଦ୍ୟାଳୟ ସମ୍ବନ୍ଧୀୟ ପ୍ରଶ୍ନ ପଚାରନ୍ତୁ।'
              : 'Ask instant study questions for Class 9 & Class 10 BSE Odisha subjects (Math, Science, Grammar, Odia) or school help.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('messages')}
          className="min-h-[42px] px-4 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <MessageSquare className="w-4 h-4 text-blue-900" />
          <span>{lang === 'or' ? 'ଶିକ୍ଷକ ବାର୍ତ୍ତା ବୋର୍ଡ' : 'Teacher Doubt Board'}</span>
        </button>
      </div>

      {/* Disabled notice if paused by Owner/Admin */}
      {!enabled && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 flex items-start gap-3 text-sm text-amber-950">
          <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">
              {lang === 'or'
                ? 'AI ଅଧ୍ୟୟନ ସହାୟକ ସାମୟିକ ଭାବେ ବନ୍ଦ ଅଛି'
                : 'AI Study Assistant is Currently Paused'}
            </p>
            <p className="text-xs text-amber-800 mt-0.5">
              {lang === 'or'
                ? 'ବିଦ୍ୟାଳୟ ପ୍ରଶାସନ ଦ୍ୱାରା AI ସହାୟକ ବନ୍ଦ କରାଯାଇଛି। ଦୟାକରି ଶିକ୍ଷକ ବାର୍ତ୍ତା ବୋର୍ଡରେ ଆପଣଙ୍କ ସନ୍ଦେହ ପଚାରନ୍ତୁ।'
                : 'School Administration has temporarily paused AI replies. Please use the Teacher Doubt Board to message your teachers.'}
            </p>
          </div>
        </div>
      )}

      {/* Ask Form Card */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-900 text-amber-300 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display text-sm font-bold text-slate-900">
                {lang === 'or' ? 'ଆପଣଙ୍କ ପ୍ରଶ୍ନ ପଚାରନ୍ତୁ' : 'Ask Your Study or School Question'}
              </p>
              <p className="text-xs text-slate-500">
                {user.role === 'student' && user.student
                  ? `${user.name} · Class ${user.student.class_level}`
                  : `${user.name} · Staff Preview`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-slate-400" />
            <select
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="min-h-[38px] px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800"
            >
              {SUBJECT_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Starter Question Buttons */}
        <div className="flex flex-wrap gap-2">
          {quickPrompts.map((qp, idx) => (
            <button
              key={idx}
              type="button"
              disabled={!enabled || sending}
              onClick={() => setQuestion(qp)}
              className="text-left text-xs px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-blue-50 hover:text-blue-900 text-slate-700 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {qp}
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <textarea
            rows={3}
            required
            disabled={!enabled || sending}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={
              lang === 'or'
                ? 'ଏଠାରେ ଆପଣଙ୍କ ଗଣିତ, ବିଜ୍ଞାନ, ଇଂରାଜୀ କିମ୍ବା ବିଦ୍ୟାଳୟ ସମ୍ବନ୍ଧୀୟ ପ୍ରଶ୍ନ ଲେଖନ୍ତୁ...'
                : 'Type your Class 9 / Class 10 study question or school query here...'
            }
            className="w-full p-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-800/20 focus:border-blue-800 disabled:bg-slate-50"
          />

          <div className="flex items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500">
              {lang === 'or'
                ? 'ସମସ୍ତ ପ୍ରଶ୍ନ ଓ ଉତ୍ତର ଆପଣଙ୍କ ବିଦ୍ୟାଳୟ ପୋର୍ଟାଲରେ ସୁରକ୍ଷିତ ଭାବେ ସଂରକ୍ଷିତ ରହେ।'
                : 'Questions and answers are saved to your study history and reviewed by school staff.'}
            </p>
            <button
              type="submit"
              disabled={!enabled || sending || !question.trim()}
              className="min-h-[44px] px-5 rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-60 inline-flex items-center gap-2 shrink-0 cursor-pointer"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>
                {sending
                  ? lang === 'or'
                    ? 'ଉତ୍ତର ପ୍ରସ୍ତୁତ ହେଉଛି...'
                    : 'Thinking...'
                  : lang === 'or'
                  ? 'ପ୍ରଶ୍ନ ପଚାରନ୍ତୁ'
                  : 'Ask AI Tutor'}
              </span>
            </button>
          </div>
        </form>
      </section>

      {/* Conversation History */}
      <section className="space-y-4">
        <h2 className="font-display text-base font-bold text-slate-900">
          {lang === 'or' ? 'ସର୍ବଶେଷ ପ୍ରଶ୍ନ ଓ ଉତ୍ତର' : 'Recent Study Q&A History'}
        </h2>

        {loading ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-sm text-slate-500">
            {t('loading')}
          </div>
        ) : messages.length === 0 ? (
          <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
            {lang === 'or'
              ? 'ଏପର୍ଯ୍ୟନ୍ତ କୌଣସି ପ୍ରଶ୍ନ ପଚରା ଯାଇନାହିଁ। ଉପରେ ଥିବା ବକ୍ସରେ ଆପଣଙ୍କ ପ୍ରଥମ ପ୍ରଶ୍ନ ଲେଖନ୍ତୁ!'
              : 'No questions asked yet. Pick a starter question above or type your own study doubt!'}
          </div>
        ) : (
          <div className="space-y-4">
            {messages.map((msg) => (
              <article
                key={msg.id}
                className="rounded-2xl bg-white border border-slate-200 overflow-hidden"
              >
                {/* Student Question */}
                <div className="px-5 py-4 bg-slate-50 border-b border-slate-100 flex items-start gap-3">
                  <div className="w-8 h-8 rounded-lg bg-blue-900 text-white flex items-center justify-center shrink-0">
                    <User className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-slate-900">{msg.student_name}</span>
                      <span>·</span>
                      <span className="font-medium text-blue-900">{msg.class_name}</span>
                      <span>·</span>
                      <span className="font-mono-num">{formatDateTime(msg.created_at)}</span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-slate-900 whitespace-pre-wrap">
                      {msg.question}
                    </p>
                  </div>
                </div>

                {/* AI Reply */}
                <div className="px-5 py-4 flex items-start gap-3">
                  <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                    <Bot className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold uppercase tracking-wider text-blue-900 mb-1">
                      L.N.K.S AI Study Assistant
                    </p>
                    <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                      {msg.ai_reply}
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
