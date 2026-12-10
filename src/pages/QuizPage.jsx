import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { ArrowLeft, ChevronLeft, ChevronRight, Clock, Lock } from "lucide-react";
import { getCourse } from "../lib/courses";
import {
  getQuestionSet,
  getMyAttempt,
  submitQuiz,
  openQuizProgress,
  getQuizProgress,
  essayCounts,
  saveQuizDraft,
  logQuizTabAway,
  logQuizNav,
  getQuestionStats,
  quizAccessNow,
} from "../lib/quiz";
import Skeleton from "../components/ui/Skeleton";
import ScratchUpload from "../components/quiz/ScratchUpload";

const Markdown = lazy(() => import("../components/ui/Markdown"));

const GROUP = 10;

const fmtDur = (sec) => {
  if (sec == null) return null;
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m} mnt ${s % 60} dtk` : `${s} dtk`;
};

const fmtDateTime = (ms) =>
  new Date(ms).toLocaleString("id-ID", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });

// mm:ss atau h:mm:ss
const fmtClock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const p = (x) => String(x).padStart(2, "0");
  return h > 0 ? `${h}:${p(m)}:${p(s % 60)}` : `${p(m)}:${p(s % 60)}`;
};

// Jawaban isian angka: cuma digit, satu pemisah desimal (. atau ,), minus
// di depan. Buang spasi/huruf/simbol lain langsung pas ketik / paste.
const sanitizeNum = (raw) => {
  let s = String(raw ?? "").replace(/[^0-9.,-]/g, "");
  const neg = s[0] === "-";
  s = s.replace(/-/g, "");
  const sep = s.search(/[.,]/);
  if (sep !== -1) {
    s = s.slice(0, sep + 1) + s.slice(sep + 1).replace(/[.,]/g, "");
  }
  return (neg ? "-" : "") + s;
};

export default function QuizPage({ review = false }) {
  const { courseId, lessonId } = useParams();
  const [data, setData] = useState({ status: "loading" });
  const [answers, setAnswers] = useState({}); // { qid: idx }
  const [current, setCurrent] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { score, total, results, duration_sec }
  const [startedAt, setStartedAt] = useState(null); // ms epoch, dari server
  const [started, setStarted] = useState(false); // udah klik "Mulai" / lanjut sesi
  const [now, setNow] = useState(() => Date.now());
  const [confirmBlanks, setConfirmBlanks] = useState(0); // >0 = modal konfirmasi kirim
  const [timeUp, setTimeUp] = useState(false); // modal "waktu habis"
  const [qStats, setQStats] = useState(null); // { [qid]: { total, correct } } — review
  const autoFiredRef = useRef(false);

  useEffect(() => {
    let alive = true;

    (async () => {
      try {
        const course = await getCourse(courseId);
        const lesson = course?.sections
          .flatMap((s) => s.items)
          .find((i) => i.id === lessonId);
        if (!alive) return;
        if (!lesson) return setData({ status: "not-found" });
        if (!lesson.question_set_id)
          return setData({ status: "ready", course, lesson, set: null });

        const set = await getQuestionSet(lesson.question_set_id);
        // Udah pernah ngerjain? -> langsung tampilkan hasilnya (1x per set).
        const attempt = await getMyAttempt(lesson.question_set_id).catch(
          () => null
        );
        if (!alive) return;
        if (attempt) {
          setResult({
            score: attempt.score,
            total: attempt.total,
            duration_sec: attempt.duration_sec ?? null,
            results: attempt.results ?? {},
          });
          if (attempt.answers && typeof attempt.answers === "object") {
            setAnswers(attempt.answers);
          }
        } else if (set) {
          // Sesi udah jalan (dari sebelumnya / device lain)? -> lanjut,
          // lewati lobby. Belum -> tampilkan lobby dulu.
          const prog = await getQuizProgress(set.id).catch(() => null);
          if (!alive) return;
          if (prog?.started_at) {
            setStartedAt(new Date(prog.started_at).getTime());
            if (prog.answers && typeof prog.answers === "object") {
              setAnswers(prog.answers);
            }
            setStarted(true);
          }
        }
        setData({ status: "ready", course, lesson, set });
      } catch (err) {
        console.error("[QuizPage] gagal memuat:", err);
        if (alive) setData({ status: "error" });
      }
    })();

    return () => {
      alive = false;
    };
  }, [courseId, lessonId]);

  const submit = useCallback(
    async ({ silent = false } = {}) => {
      if (busy || result || data.status !== "ready" || !data.set) return;
      const qs = data.set.questions ?? [];
      if (!silent) {
        const blanks = qs.filter((qq) => {
          const v = answers[qq.id];
          if (qq.type === "table") {
            const rows = qq.table_rows ?? [];
            return !(rows.length > 0 && rows.every((_, i) => v?.[i] != null));
          }
          if (typeof v === "string") return v.trim() === "";
          return Array.isArray(v) ? v.length === 0 : v == null;
        }).length;
        // Ada yang kosong -> minta konfirmasi lewat modal, jangan submit dulu.
        if (blanks > 0) {
          setConfirmBlanks(blanks);
          return;
        }
      }
      setConfirmBlanks(0);
      setBusy(true);
      try {
        const durationMs = startedAt != null ? Date.now() - startedAt : null;
        const res = await submitQuiz(lessonId, data.set.id, answers, durationMs);
        setResult(res);
        setCurrent(0);
      } catch (err) {
        if (!silent) window.alert(err?.message ?? "Gagal submit.");
      } finally {
        setBusy(false);
      }
    },
    [busy, result, data, answers, lessonId, startedAt]
  );

  const limitMs =
    data.status === "ready" && data.set?.time_limit_min
      ? data.set.time_limit_min * 60000
      : null;

  const handleStart = async () => {
    if (busy || data.status !== "ready" || !data.set) return;
    setBusy(true);
    try {
      const prog = await openQuizProgress(lessonId);
      if (prog?.started_at) setStartedAt(new Date(prog.started_at).getTime());
      if (prog?.answers && typeof prog.answers === "object") {
        setAnswers(prog.answers);
      }
      setStarted(true);
    } catch (err) {
      window.alert(err?.message ?? "Gagal memulai.");
    } finally {
      setBusy(false);
    }
  };

  // Simpan draft jawaban ke server (ter-debounce) -> lanjut di device lain.
  useEffect(() => {
    if (data.status !== "ready" || !data.set || result || !started) return;
    const t = setTimeout(() => {
      saveQuizDraft(data.set.id, answers).catch((e) =>
        console.warn("[QuizPage] draft gagal disimpan:", e)
      );
    }, 800);
    return () => clearTimeout(t);
  }, [answers, data, result, started]);

  // Catat tiap murid pindah tab lalu balik (buat riwayat pengerjaan admin).
  useEffect(() => {
    if (data.status !== "ready" || !data.set || result || !started) return;
    const setId = data.set.id;
    let hiddenAt = null;
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt == null) return;
      const away = Date.now() - hiddenAt;
      hiddenAt = null;
      if (away < 1000) return; // kedip sekilas, abaikan
      logQuizTabAway(setId, away).catch((e) =>
        console.warn("[QuizPage] log pindah tab gagal:", e)
      );
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [data, result, started]);

  // Catat tiap murid buka nomor soal (awal sesi/lanjut + tiap pindah nomor).
  const lastNavRef = useRef(null);
  useEffect(() => {
    if (data.status !== "ready" || !data.set || result || !started) return;
    const qid = data.set.questions?.[current]?.id;
    if (!qid || lastNavRef.current === qid) return;
    lastNavRef.current = qid;
    logQuizNav(data.set.id, qid).catch((e) =>
      console.warn("[QuizPage] log buka soal gagal:", e)
    );
  }, [current, data, result, started]);

  // Detak per detik buat tampilan timer.
  useEffect(() => {
    if (data.status !== "ready" || !data.set || result || startedAt == null)
      return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [data, result, startedAt]);

  // Auto-submit kalau batas waktu set kelewat.
  useEffect(() => {
    if (
      data.status !== "ready" ||
      !data.set ||
      result ||
      startedAt == null ||
      limitMs == null
    )
      return;
    const fire = () => {
      if (autoFiredRef.current) return;
      autoFiredRef.current = true;
      setConfirmBlanks(0);
      setTimeUp(true);
      submit({ silent: true });
    };
    const left = startedAt + limitMs - Date.now();
    if (left <= 0) {
      fire();
      return;
    }
    const t = setTimeout(fire, left);
    return () => clearTimeout(t);
  }, [data, result, submit, startedAt, limitMs]);

  // Esc nutup modal konfirmasi kirim.
  useEffect(() => {
    if (!confirmBlanks) return;
    const onKey = (e) => e.key === "Escape" && setConfirmBlanks(0);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmBlanks]);

  // Statistik % benar per soal — cuma di halaman review.
  useEffect(() => {
    if (!review || data.status !== "ready" || !data.set) return;
    let alive = true;
    getQuestionStats(data.set.id)
      .then((s) => alive && setQStats(s))
      .catch((e) => console.warn("[QuizPage] statistik soal gagal:", e));
    return () => {
      alive = false;
    };
  }, [review, data]);

  const backLink = (
    <Link
      to={`/course/${courseId}/materi`}
      className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-800"
    >
      <ArrowLeft size={14} /> Kembali ke materi
    </Link>
  );

  const timeUpModal = timeUp && (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4">
      <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl">
        <p className="text-sm font-bold text-zinc-900">Waktu habis</p>
        <p className="mt-1.5 text-sm text-zinc-600">
          Jawaban kamu sudah otomatis dikirim.
        </p>
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={() => setTimeUp(false)}
            className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-brand-600"
          >
            Lihat hasil
          </button>
        </div>
      </div>
    </div>
  );

  if (data.status === "loading") {
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <Skeleton className="h-3 w-32" />
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }
  if (data.status === "error")
    return (
      <div className="mx-auto max-w-2xl">
        {backLink}
        <p className="mt-4 text-sm text-zinc-500">Gagal memuat soal.</p>
      </div>
    );
  if (data.status === "not-found")
    return (
      <div className="mx-auto max-w-2xl">
        {backLink}
        <p className="mt-4 text-sm text-zinc-500">Materi tidak ditemukan.</p>
      </div>
    );

  const { course, lesson, set } = data;
  const questions = set?.questions ?? [];
  const total = questions.length;

  // Tabel: dianggap terjawab kalau SEMUA baris udah dipilih.
  const tableDone = (qq, v) => {
    const rows = qq.table_rows ?? [];
    return rows.length > 0 && rows.every((_, i) => v?.[i] != null);
  };

  const isAnswered = (qq) => {
    const v = answers[qq.id];
    if (qq.type === "table") return tableDone(qq, v);
    if (typeof v === "string") return v.trim() !== "";
    return Array.isArray(v) ? v.length > 0 : v != null;
  };

  // Pilih opsi. multi = toggle di array; single = ganti.
  const pick = (qq, oi) =>
    setAnswers((a) => {
      if (qq.type !== "multi") return { ...a, [qq.id]: oi };
      const cur = Array.isArray(a[qq.id]) ? a[qq.id] : [];
      const next = cur.includes(oi)
        ? cur.filter((x) => x !== oi)
        : [...cur, oi].sort((m, n) => m - n);
      return { ...a, [qq.id]: next };
    });

  // Tabel: set kolom terpilih buat satu baris.
  const pickRow = (qq, ri, ci) =>
    setAnswers((a) => {
      const cur = Array.isArray(a[qq.id]) ? [...a[qq.id]] : [];
      cur[ri] = ci;
      return { ...a, [qq.id]: cur };
    });

  const answeredCount = questions.filter(isAnswered).length;

  const header = (
    <div>
      <p className="text-xs text-zinc-400">{course.title}</p>
      <h1 className="mt-1 text-xl font-bold tracking-tight text-zinc-900">
        {lesson.title}
      </h1>
      {set?.description && (
        <p className="mt-1 text-xs text-zinc-500">{set.description}</p>
      )}
    </div>
  );

  // ── Soal belum ada ────────────────────────────────────────────────
  if (!set || total === 0) {
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        {backLink}
        {header}
        <p className="rounded-2xl border border-dashed border-zinc-300 bg-white px-6 py-10 text-center text-sm text-zinc-400">
          Soal belum tersedia.
        </p>
      </div>
    );
  }

  // ── Review: lihat soal + jawaban sendiri (halaman terpisah) ──────
  if (review) {
    // Peek: akses ditutup + by-pass -> lihat DAFTAR SOAL doang (tanpa
    // jawaban / skor / statistik). Selain itu wajib udah punya hasil.
    const acc = quizAccessNow(lesson, now);
    const peek = !result && !acc.open && lesson.soal_bypass === true;
    if (!result && !peek)
      return (
        <Navigate replace to={`/course/${courseId}/soal/${lessonId}`} />
      );
    const gStart = Math.floor(current / GROUP) * GROUP;
    const gEnd = Math.min(gStart + GROUP, total);
    const q = questions[current];
    const chosen = answers[q.id];
    const picked = (oi) =>
      Array.isArray(chosen) ? chosen.includes(oi) : chosen === oi;
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        <Link
          to={`/course/${courseId}/soal/${lessonId}`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-800"
        >
          <ArrowLeft size={14} /> {peek ? "Kembali" : "Kembali ke hasil"}
        </Link>
        {header}

        {/* Strip nomor soal, per 10 — sama kaya pas ngerjain */}
        <div className="flex items-center justify-center gap-1.5">
          {gStart > 0 && (
            <button
              type="button"
              onClick={() => setCurrent(gStart - GROUP)}
              aria-label="10 soal sebelumnya"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-zinc-200 text-zinc-500 transition-colors hover:bg-zinc-50"
            >
              <ChevronLeft size={15} />
            </button>
          )}
          <div className="flex flex-wrap justify-center gap-1.5">
            {Array.from({ length: gEnd - gStart }, (_, k) => {
              const idx = gStart + k;
              const answered = isAnswered(questions[idx]);
              const active = idx === current;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setCurrent(idx)}
                  className={`h-8 w-8 shrink-0 rounded-lg border text-xs font-semibold transition-colors ${
                    active
                      ? "border-brand-500 bg-brand-500 text-white"
                      : answered
                        ? "border-teal-300 bg-teal-50 text-teal-700"
                        : "border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50"
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
          {gEnd < total && (
            <button
              type="button"
              onClick={() => setCurrent(gEnd)}
              aria-label="10 soal berikutnya"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-zinc-200 text-zinc-500 transition-colors hover:bg-zinc-50"
            >
              <ChevronRight size={15} />
            </button>
          )}
        </div>

        <Suspense fallback={<Skeleton className="h-40 w-full rounded-2xl" />}>
          <div className="rounded-2xl border border-zinc-200/80 bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-zinc-400">
                Soal {current + 1} dari {total}
                {!peek && qStats?.[q.id]?.total ? (
                  <>
                    {" · Dijawab benar oleh "}
                    <span className="font-semibold text-zinc-500">
                      {Math.round(
                        (qStats[q.id].correct / qStats[q.id].total) * 100
                      )}
                      %
                    </span>
                    {" peserta"}
                  </>
                ) : null}
              </p>
              {!peek && !isAnswered(q) && (
                <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-400">
                  Belum dijawab
                </span>
              )}
            </div>
            <div className="mt-1.5 text-sm font-medium text-zinc-900">
              <Markdown>{q.prompt}</Markdown>
            </div>
            {q.type === "essay" ? (
              peek ? (
                <div className="mt-3 rounded-lg border border-dashed border-zinc-300 px-3 py-2 text-sm text-zinc-400">
                  Essay
                </div>
              ) : (
                <div className="mt-3 flex flex-col gap-2">
                  <div className="whitespace-pre-wrap break-words rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-700">
                    {typeof chosen === "string" && chosen.trim() !== ""
                      ? chosen
                      : "—"}
                  </div>
                  <p className="text-xs font-semibold">
                    {result?.results?.[q.id] === true ? (
                      <span className="text-teal-700">Dinilai: benar</span>
                    ) : result?.results?.[q.id] === false ? (
                      <span className="text-rose-600">Dinilai: salah</span>
                    ) : (
                      <span className="text-zinc-400">
                        Menunggu penilaian dari pengajar
                      </span>
                    )}
                  </p>
                </div>
              )
            ) : q.type === "number" ? (
              peek ? (
                <div className="mt-3 rounded-lg border border-dashed border-zinc-300 px-3 py-2 text-sm text-zinc-400">
                  Isian angka
                </div>
              ) : (
                <div className="mt-3 rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-700">
                  Jawaban kamu:{" "}
                  <span className="font-semibold text-brand-800">
                    {typeof chosen === "string" && chosen.trim() !== ""
                      ? chosen
                      : "—"}
                  </span>
                </div>
              )
            ) : q.type === "table" ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr>
                      <th className="px-2 py-1.5" />
                      {q.options.map((col, ci) => (
                        <th
                          key={ci}
                          className="px-2 py-1.5 text-center text-xs font-semibold text-zinc-500"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(q.table_rows ?? []).map((row, ri) => (
                      <tr key={ri} className="border-t border-zinc-100">
                        <td className="px-2 py-2 align-middle text-zinc-700">
                          <Markdown inline>{row}</Markdown>
                        </td>
                        {q.options.map((_, ci) => {
                          const on =
                            Array.isArray(chosen) && chosen[ri] === ci;
                          return (
                            <td
                              key={ci}
                              className={`px-2 py-2 text-center ${
                                on ? "bg-brand-50" : ""
                              }`}
                            >
                              <span
                                className={`mx-auto grid h-5 w-5 place-items-center rounded-full border-2 ${
                                  on ? "border-brand-500" : "border-zinc-200"
                                }`}
                              >
                                <span
                                  className={`h-2.5 w-2.5 rounded-full ${
                                    on ? "bg-brand-500" : "bg-transparent"
                                  }`}
                                />
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!peek &&
                  (!Array.isArray(chosen) ||
                    chosen.every((x) => x == null)) && (
                    <p className="mt-1 text-[11px] text-zinc-400">
                      Belum kamu jawab.
                    </p>
                  )}
              </div>
            ) : (
            <div className="mt-3 flex flex-col gap-2">
              {q.options.map((opt, oi) => (
                <div
                  key={oi}
                  className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-sm ${
                    picked(oi)
                      ? "border-brand-500 bg-brand-50 text-brand-800"
                      : "border-zinc-200 text-zinc-600"
                  }`}
                >
                  <span
                    className={`grid h-6 w-6 shrink-0 place-items-center border text-xs font-bold ${
                      q.type === "multi" ? "rounded-md" : "rounded-full"
                    } ${
                      picked(oi)
                        ? "border-brand-500 bg-brand-500 text-white"
                        : "border-zinc-300 text-zinc-400"
                    }`}
                  >
                    {String.fromCharCode(65 + oi)}
                  </span>
                  <Markdown inline>{opt}</Markdown>
                  {picked(oi) && (
                    <span className="ml-auto shrink-0 rounded bg-brand-500 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      Jawaban kamu
                    </span>
                  )}
                </div>
              ))}
            </div>
            )}
          </div>
        </Suspense>

        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setCurrent((c) => c - 1)}
            disabled={current === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3.5 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-50 disabled:opacity-40"
          >
            <ChevronLeft size={15} /> Sebelumnya
          </button>
          <button
            type="button"
            onClick={() => setCurrent((c) => c + 1)}
            disabled={current === total - 1}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3.5 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-50 disabled:opacity-40"
          >
            Berikutnya <ChevronRight size={15} />
          </button>
        </div>
      </div>
    );
  }

  // ── Hasil ─────────────────────────────────────────────────────────
  if (result) {
    // Sampai 2 desimal, tapi buang nol di belakang (50 bukan 50.00; 3.33; 66.67).
    const p = result.total
      ? +((result.score / result.total) * 100).toFixed(2)
      : 0;
    const pendingEssays = questions.filter(
      (qq) => qq.type === "essay" && result.results?.[qq.id] == null
    ).length;
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        {backLink}
        {header}

        <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 text-center">
          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
            Skor kamu
          </p>
          <p className="mt-1 text-3xl font-bold text-zinc-900">
            {result.score}
            <span className="text-lg text-zinc-400"> / {result.total}</span>
          </p>
          <p className="mt-1 text-sm font-semibold text-zinc-400">({p}%)</p>
          {result.duration_sec != null && (
            <p className="mt-2 text-xs text-zinc-400">
              Waktu pengerjaan: {fmtDur(result.duration_sec)}
            </p>
          )}
          {pendingEssays > 0 && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-700">
              {pendingEssays} soal essay menunggu penilaian pengajar. Skor akan
              bertambah setelah dinilai.
            </p>
          )}
          <Link
            to={`/course/${courseId}/soal/${lessonId}/review`}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3.5 py-2 text-xs font-semibold text-zinc-600 transition-colors hover:bg-zinc-50"
          >
            Lihat Soal
          </Link>
        </div>
        {lesson.scratch_enabled === true && (
          <ScratchUpload lessonId={lessonId} />
        )}
        {timeUpModal}
      </div>
    );
  }

  // ── Lobby (instruksi + tombol Mulai) ────────────────────────────
  if (!started) {
    const limitMin = set.time_limit_min ?? null;
    const access = quizAccessNow(lesson, now);
    // By-pass: akses ketutup TAPI admin izinin lihat daftar soal (read-only).
    const bypassView = !access.open && lesson.soal_bypass === true;
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        {backLink}
        {header}

        <div className="rounded-2xl border border-zinc-200/80 bg-white p-6">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-zinc-500">
            <span>{total} soal</span>
            {limitMin != null && (
              <span className="inline-flex items-center gap-1">
                <Clock size={13} /> {limitMin} menit
              </span>
            )}
            <span>1x kesempatan</span>
          </div>

          {set.intro && (
            <div className="mt-4 border-t border-zinc-100 pt-4">
              <Suspense
                fallback={<Skeleton className="h-16 w-full rounded" />}
              >
                <Markdown className="text-sm text-zinc-700">
                  {set.intro}
                </Markdown>
              </Suspense>
            </div>
          )}

          {!access.open ? (
            <div className="mt-5 flex items-center gap-2.5 rounded-lg border border-dashed border-zinc-300 bg-zinc-50 px-4 py-3">
              <Lock size={15} className="shrink-0 text-zinc-400" />
              <p className="text-xs font-medium text-zinc-500">
                {access.reason === "before" ? (
                  <>
                    Akses latihan ini baru dibuka mulai{" "}
                    <span className="font-semibold text-zinc-700">
                      {fmtDateTime(access.at)}
                    </span>
                    .{" "}
                    {bypassView && "Kamu belum bisa mengerjakannya."}
                  </>
                ) : access.reason === "after" ? (
                  <>
                    Akses latihan ini sudah ditutup sejak{" "}
                    <span className="font-semibold text-zinc-700">
                      {fmtDateTime(access.at)}
                    </span>
                    .{" "}
                    {bypassView && "Kamu sudah nggak bisa mengerjakannya."}
                  </>
                ) : (
                  <>
                    Akses latihan ini ditutup karena sesi pengerjaan belum
                    dimulai atau sudah berakhir.{" "}
                    {bypassView && "Kamu nggak bisa mengerjakannya."}
                  </>
                )}
                {bypassView && " Tapi kamu masih bisa lihat daftar soalnya."}
              </p>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleStart}
              disabled={busy}
              className="mt-5 w-full rounded-lg bg-brand-500 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-brand-600 disabled:opacity-50"
            >
              {busy ? "Memulai…" : "MULAI SEKARANG"}
            </button>
          )}

          {bypassView && (
            <Link
              to={`/course/${courseId}/soal/${lessonId}/review`}
              className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-lg border border-brand-500 px-4 py-2.5 text-sm font-bold text-brand-600 transition-colors hover:bg-brand-50"
            >
              Lihat Soal
            </Link>
          )}
        </div>
      </div>
    );
  }

  // ── Ngerjakan (satu soal per layar) ──────────────────────────────
  const q = questions[current];
  const groupStart = Math.floor(current / GROUP) * GROUP;
  const groupEnd = Math.min(groupStart + GROUP, total);
  const isLast = current === total - 1;

  const elapsedMs = startedAt != null ? Math.max(0, now - startedAt) : 0;
  const remainingMs = limitMs != null ? limitMs - elapsedMs : null;
  const timerTone =
    remainingMs == null
      ? "text-zinc-400"
      : remainingMs < 60000
        ? "text-rose-600"
        : remainingMs < 5 * 60000
          ? "text-amber-600"
          : "text-zinc-400";

  return (
    <div className="flex min-h-full flex-col">
      <div className="mx-auto my-auto flex w-full max-w-2xl flex-col gap-5 py-2">
        {backLink}
        {header}

        <div className="flex items-center justify-between gap-3">
          {startedAt != null ? (
            <p
              className={`inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums ${timerTone}`}
            >
              <Clock size={13} />
              {remainingMs != null
                ? `Sisa waktu ${fmtClock(remainingMs)}`
                : `Waktu ${fmtClock(elapsedMs)}`}
            </p>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={() => submit()}
            disabled={busy}
            className="shrink-0 rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-brand-600 disabled:opacity-50"
          >
            {busy
              ? "Mengirim…"
              : `Kirim jawaban · ${answeredCount}/${total}`}
          </button>
        </div>

        {/* Strip nomor soal, per 10 */}
        <div className="flex items-center justify-center gap-1.5">
          {groupStart > 0 && (
            <button
              type="button"
              onClick={() => setCurrent(groupStart - GROUP)}
              aria-label="10 soal sebelumnya"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-zinc-200 text-zinc-500 transition-colors hover:bg-zinc-50"
            >
              <ChevronLeft size={15} />
            </button>
          )}
          <div className="flex flex-wrap justify-center gap-1.5">
            {Array.from({ length: groupEnd - groupStart }, (_, k) => {
              const idx = groupStart + k;
              const answered = isAnswered(questions[idx]);
              const active = idx === current;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setCurrent(idx)}
                  className={`h-8 w-8 shrink-0 rounded-lg border text-xs font-semibold transition-colors ${
                    active
                      ? "border-brand-500 bg-brand-500 text-white"
                      : answered
                        ? "border-teal-300 bg-teal-50 text-teal-700"
                        : "border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50"
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
          {groupEnd < total && (
            <button
              type="button"
              onClick={() => setCurrent(groupEnd)}
              aria-label="10 soal berikutnya"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-zinc-200 text-zinc-500 transition-colors hover:bg-zinc-50"
            >
              <ChevronRight size={15} />
            </button>
          )}
        </div>

        {/* Soal */}
        <div className="rounded-2xl border border-zinc-200/80 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-zinc-400">
              Soal {current + 1} dari {total}
            </p>
            {isAnswered(q) && (
              <button
                type="button"
                onClick={() =>
                  setAnswers((a) => {
                    const next = { ...a };
                    delete next[q.id];
                    return next;
                  })
                }
                className="text-xs font-medium text-zinc-400 transition-colors hover:text-rose-500"
              >
                Clear
              </button>
            )}
          </div>
          <Suspense
            fallback={<Skeleton className="mt-3 h-40 w-full rounded" />}
          >
            <div className="mt-1.5 text-sm font-medium text-zinc-900">
              <Markdown>{q.prompt}</Markdown>
            </div>
            {q.type === "multi" && (
              <p className="mt-1 text-xs font-medium text-brand-600">
                Bisa pilih lebih dari satu.
              </p>
            )}
            {q.type === "essay" ? (
              <div className="mt-3">
                <textarea
                  value={typeof answers[q.id] === "string" ? answers[q.id] : ""}
                  onChange={(e) =>
                    setAnswers((a) => ({ ...a, [q.id]: e.target.value }))
                  }
                  rows={8}
                  placeholder="Tulis jawabanmu di sini…"
                  className="w-full resize-y rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900 outline-none transition-colors focus:border-brand-500"
                />
                <p className="mt-1 text-[11px] text-zinc-400">
                  {(() => {
                    const c = essayCounts(answers[q.id]);
                    return `${c.words} kata · ${c.chars} karakter`;
                  })()}
                </p>
              </div>
            ) : q.type === "number" ? (
              <div className="mt-3">
                <input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={
                    typeof answers[q.id] === "string" ? answers[q.id] : ""
                  }
                  onChange={(e) =>
                    setAnswers((a) => ({
                      ...a,
                      [q.id]: sanitizeNum(e.target.value),
                    }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === " " || e.key === "Spacebar")
                      e.preventDefault();
                  }}
                  placeholder="Ketik jawaban berupa angka…"
                  className="w-full max-w-xs rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900 outline-none transition-colors focus:border-brand-500"
                />
                <p className="mt-1 text-[11px] text-zinc-400">
                  Contoh: 3.14 atau 3,14
                </p>
              </div>
            ) : q.type === "table" ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr>
                      <th className="px-2 py-1.5" />
                      {q.options.map((col, ci) => (
                        <th
                          key={ci}
                          className="px-2 py-1.5 text-center text-xs font-semibold text-zinc-500"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(q.table_rows ?? []).map((row, ri) => {
                      const chosen = answers[q.id];
                      return (
                        <tr key={ri} className="border-t border-zinc-100">
                          <td className="px-2 py-2 align-middle text-zinc-800">
                            <Markdown inline>{row}</Markdown>
                          </td>
                          {q.options.map((_, ci) => {
                            const on =
                              Array.isArray(chosen) && chosen[ri] === ci;
                            return (
                              <td key={ci} className="px-2 py-2 text-center">
                                <label className="inline-flex cursor-pointer">
                                  <input
                                    type="radio"
                                    name={`${q.id}:${ri}`}
                                    checked={on}
                                    onChange={() => pickRow(q, ri, ci)}
                                    className="sr-only"
                                  />
                                  <span
                                    className={`grid h-5 w-5 place-items-center rounded-full border-2 transition-colors ${
                                      on
                                        ? "border-brand-500"
                                        : "border-zinc-300"
                                    }`}
                                  >
                                    <span
                                      className={`h-2.5 w-2.5 rounded-full ${
                                        on ? "bg-brand-500" : "bg-transparent"
                                      }`}
                                    />
                                  </span>
                                </label>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
            <div className="mt-3 flex flex-col gap-2">
              {q.options.map((opt, oi) => {
                const multi = q.type === "multi";
                const chosen = answers[q.id];
                const picked = multi
                  ? Array.isArray(chosen) && chosen.includes(oi)
                  : chosen === oi;
                return (
                  <label
                    key={oi}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors ${
                      picked
                        ? "border-brand-500 bg-brand-50 text-brand-800"
                        : "border-zinc-200 text-zinc-700 hover:bg-zinc-50"
                    }`}
                  >
                    <input
                      type={multi ? "checkbox" : "radio"}
                      name={q.id}
                      checked={picked}
                      onChange={() => pick(q, oi)}
                      className="sr-only"
                    />
                    <span
                      className={`grid h-6 w-6 shrink-0 place-items-center border text-xs font-bold ${
                        multi ? "rounded-md" : "rounded-full"
                      } ${
                        picked
                          ? "border-brand-500 bg-brand-500 text-white"
                          : "border-zinc-300 text-zinc-500"
                      }`}
                    >
                      {String.fromCharCode(65 + oi)}
                    </span>
                    <Markdown inline>{opt}</Markdown>
                  </label>
                );
              })}
            </div>
            )}
          </Suspense>
        </div>

        {/* Navigasi */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setCurrent((c) => c - 1)}
            disabled={current === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3.5 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-50 disabled:opacity-40"
          >
            <ChevronLeft size={15} /> Sebelumnya
          </button>

          {!isLast && (
            <button
              type="button"
              onClick={() => setCurrent((c) => c + 1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3.5 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-50"
            >
              Berikutnya <ChevronRight size={15} />
            </button>
          )}
        </div>
      </div>

      {confirmBlanks > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4"
          onClick={() => setConfirmBlanks(0)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-sm font-bold text-zinc-900">
              Kirim jawaban sekarang?
            </p>
            <p className="mt-1.5 text-sm text-zinc-600">
              Masih ada{" "}
              <span className="font-semibold text-zinc-900">
                {confirmBlanks} soal
              </span>{" "}
              yang belum dijawab.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmBlanks(0)}
                className="rounded-lg border border-zinc-200 px-3.5 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-50"
              >
                Lanjut kerjakan
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmBlanks(0);
                  submit({ silent: true });
                }}
                className="rounded-lg bg-brand-500 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-brand-600"
              >
                Kirim sekarang
              </button>
            </div>
          </div>
        </div>
      )}

      {timeUpModal}
    </div>
  );
}
