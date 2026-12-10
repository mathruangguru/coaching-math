import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import {
  Search,
  ArrowLeft,
  ArrowRight,
  RotateCcw,
  Check,
  History,
  Flag,
  Image as ImageIcon,
  X,
} from "lucide-react";
import { getUsers } from "../../lib/users";
import {
  getQuestionSets,
  getQuestionSetAdmin,
  getAllAttempts,
  getAllQuizProgress,
  getQuizProgressAudit,
  getQuizTabAways,
  getQuizNavLog,
  getQuizAutosaveBursts,
  getQuizAiReviews,
  setQuizAiReview,
  clearQuizAiReview,
  deleteAttempt,
  gradeEssay,
  essayCounts,
  toAnswerArray,
  sameAnswerSet,
} from "../../lib/quiz";
import { getScratchCounts, listScratch } from "../../lib/scratch";
import Skeleton from "../../components/ui/Skeleton";

const Markdown = lazy(() => import("../../components/ui/Markdown"));

const keyOf = (q) => q.answers ?? [q.answer ?? 0];
const letters = (v) =>
  toAnswerArray(v)
    .map((i) => String.fromCharCode(65 + i))
    .join("") || "–";

const parseNum = (v) => {
  if (v == null || v === "") return NaN;
  return Number(String(v).trim().replace(",", "."));
};
// Kunci soal isian angka, buat baris "Kunci" di matrix.
const numKeyLabel = (q) =>
  q.answer_num == null
    ? "–"
    : `${q.answer_num}${Number(q.answer_tol) > 0 ? ` ±${q.answer_tol}` : ""}`;
// Kunci soal tabel -> huruf kolom per baris, mis. "ABBA".
const rowKeysOf = (q) => (Array.isArray(q.row_keys) ? q.row_keys.map(Number) : []);
const tableKeyLabel = (q) => {
  const rk = rowKeysOf(q);
  return rk.length ? rk.map((i) => String.fromCharCode(65 + i)).join("") : "–";
};
// Jawaban tabel -> huruf kolom per baris ("·" = belum dijawab).
const tablePickLabel = (chosen, n) =>
  Array.from({ length: n }, (_, i) => {
    const c = Array.isArray(chosen) ? chosen[i] : null;
    return c == null ? "·" : String.fromCharCode(65 + Number(c));
  }).join("");
// Jumlah baris benar di jawaban tabel.
const tableRowsRight = (q, chosen) => {
  const rk = rowKeysOf(q);
  const pick = Array.isArray(chosen) ? chosen : [];
  return rk.reduce((n, k, i) => n + (Number(pick[i]) === k ? 1 : 0), 0);
};
// Essay dinilai manual: `graded` = attempt.results[q.id] (true/false/undefined).
const isBlankText = (v) => v == null || String(v).trim() === "";
// Jawaban murid buat soal ini benar? `graded` cuma dipakai buat essay.
const qCorrect = (q, chosen, graded) => {
  if (q.type === "essay") return graded === true;
  if (q.type === "number") {
    const v = parseNum(chosen);
    const key = q.answer_num == null ? NaN : Number(q.answer_num);
    return (
      Number.isFinite(v) &&
      Number.isFinite(key) &&
      Math.abs(v - key) <= Math.abs(Number(q.answer_tol) || 0)
    );
  }
  if (q.type === "table") {
    const rk = rowKeysOf(q);
    const pick = Array.isArray(chosen) ? chosen : [];
    return rk.length > 0 && rk.every((k, i) => Number(pick[i]) === k);
  }
  return sameAnswerSet(chosen, keyOf(q));
};

// Format jawaban murid (bukan kunci) buat satu soal — dipakai di modal
// riwayat progress buat nampilin detail autosave. null = belum dijawab.
function answerLabel(q, chosen) {
  if (!q) return chosen == null ? null : String(chosen);
  const isNum = q.type === "number";
  const isEssay = q.type === "essay";
  const isTable = q.type === "table";
  const blank = isNum || isEssay
    ? isBlankText(chosen)
    : isTable
      ? !Array.isArray(chosen) || chosen.every((x) => x == null)
      : toAnswerArray(chosen).length === 0;
  if (blank) return null;
  if (isNum || isEssay) return String(chosen);
  if (isTable)
    return tablePickLabel(chosen, q.table_rows?.length ?? rowKeysOf(q).length);
  return letters(chosen);
}

// Soal yang jawabannya berubah antara dua snapshot answers jsonb berurutan.
function diffAnswers(prev, curr) {
  const keys = new Set([
    ...Object.keys(prev ?? {}),
    ...Object.keys(curr ?? {}),
  ]);
  const out = [];
  for (const qid of keys) {
    const before = (prev ?? {})[qid];
    const after = (curr ?? {})[qid];
    if (JSON.stringify(before ?? null) !== JSON.stringify(after ?? null)) {
      out.push({ qid, before, after });
    }
  }
  return out;
}

function fullName(u) {
  return (
    [u.first_name, u.last_name].filter(Boolean).join(" ") || u.email || u.id
  );
}

function fmtDate(iso) {
  try {
    return new Date(iso).toLocaleDateString("id-ID", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function fmtDur(sec) {
  if (sec == null) return null;
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}m ${s % 60}d` : `${s}d`;
}

function fmtAgo(iso) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "baru aja";
  if (m < 60) return `${m} mnt lalu`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} jam lalu`;
  return `${Math.round(h / 24)} hari lalu`;
}

function fmtDateTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("id-ID", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "—";
  }
}

const AUDIT_OP_STYLE = {
  INSERT: "bg-teal-50 text-teal-700",
  UPDATE: "bg-zinc-100 text-zinc-500",
  DELETE: "bg-rose-50 text-rose-600",
};
const AUDIT_OP_LABEL = {
  INSERT: "Mulai (insert)",
  UPDATE: "Autosave (update)",
  DELETE: "Selesai / dihapus",
};

// ── Flag "AI Detected" ──────────────────────────────────────────────
// Sinyal otomatis = petunjuk lemah buat ngarahin admin, BUKAN bukti. Yang
// menentukan tetap keputusan admin (confirmed / dismissed), disimpan di
// coaching_quiz_ai_reviews (supabase/quiz-ai-flag.sql).
const AI_FAST_SEC_PER_Q = 10; // rata-rata detik per soal di bawah ini...
const AI_FAST_MIN_PCT = 80; // ...dengan skor minimal segini = mencurigakan
const AI_BURST_MIN = 4; // soal terisi sekaligus di satu autosave

function aiSignals(a, burst) {
  const out = [];
  const total = a.total || 0;
  if (a.duration_sec != null && total >= 3) {
    const per = a.duration_sec / total;
    const p = pct(a.score, a.total);
    if (per < AI_FAST_SEC_PER_Q && p >= AI_FAST_MIN_PCT) {
      out.push(
        `Waktu sangat singkat: ${fmtDur(a.duration_sec)} untuk ${total} soal (~${Math.round(per)} dtk/soal) dengan skor ${p}%.`
      );
    }
  }
  if (burst >= AI_BURST_MIN) {
    out.push(
      `${burst} soal terisi sekaligus dalam satu autosave — biasanya jawaban masuk satu per satu.`
    );
  }
  return out;
}

// Muat burst autosave + keputusan admin buat semua set yang ada di `attempts`.
// Gagal (mis. SQL belum dijalankan) -> diam, sinyal waktu tetap jalan.
function useAiFlags(attempts) {
  const setKey = useMemo(
    () =>
      [...new Set(attempts.map((a) => a.set_id).filter(Boolean))]
        .sort()
        .join("|") + `#${attempts.length}`,
    [attempts]
  );
  const [state, setState] = useState({
    bursts: new Map(),
    reviews: new Map(),
  });

  useEffect(() => {
    let alive = true;
    const ids = setKey.split("#")[0].split("|").filter(Boolean);
    Promise.all(
      ids.map(async (id) => {
        const [b, r] = await Promise.all([
          getQuizAutosaveBursts(id).catch((e) => {
            console.warn("[admin] burst autosave nggak kebaca:", e);
            return new Map();
          }),
          getQuizAiReviews(id).catch((e) => {
            console.warn("[admin] review AI nggak kebaca:", e);
            return new Map();
          }),
        ]);
        return { id, b, r };
      })
    ).then((res) => {
      if (!alive) return;
      const bursts = new Map();
      const reviews = new Map();
      for (const { id, b, r } of res) {
        for (const [uid, n] of b) bursts.set(`${uid}|${id}`, n);
        for (const [aid, v] of r) reviews.set(aid, v);
      }
      setState({ bursts, reviews });
    });
    return () => {
      alive = false;
    };
  }, [setKey]);

  const setReview = (attemptId, review) =>
    setState((s) => {
      const reviews = new Map(s.reviews);
      if (review) reviews.set(attemptId, review);
      else reviews.delete(attemptId);
      return { ...s, reviews };
    });

  return { ...state, setReview };
}

// Jumlah foto coret-coretan per attempt (Map attempt_id -> n). Gagal (mis.
// SQL belum dijalankan) -> kosong, tabel tetap jalan.
function useScratchCounts(attempts) {
  const setKey = useMemo(
    () =>
      [...new Set(attempts.map((a) => a.set_id).filter(Boolean))]
        .sort()
        .join("|") + `#${attempts.length}`,
    [attempts]
  );
  const [counts, setCounts] = useState(() => new Map());

  // Ikut ke-refresh tiap `attempts` diganti (auto-refresh halaman 15 dtk),
  // biar foto yang baru masuk muncul tanpa reload.
  useEffect(() => {
    let alive = true;
    const ids = setKey.split("#")[0].split("|").filter(Boolean);
    Promise.all(ids.map((id) => getScratchCounts(id).catch(() => new Map())))
      .then((maps) => {
        if (!alive) return;
        const all = new Map();
        for (const m of maps) for (const [k, v] of m) all.set(k, v);
        setCounts(all);
      });
    return () => {
      alive = false;
    };
  }, [setKey, attempts]);

  return counts;
}

function AiFlagButton({ flag, onClick }) {
  const pill =
    "inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ring-1 transition-colors";
  if (flag.verdict === "confirmed")
    return (
      <button
        type="button"
        onClick={onClick}
        title={
          flag.note
            ? `AI Detected — ${flag.note}`
            : "AI Detected (ditandai admin). Klik buat ubah."
        }
        className={`${pill} bg-rose-50 text-rose-600 ring-rose-200 hover:bg-rose-100`}
      >
        <Flag size={10} /> AI Detected
      </button>
    );
  if (!flag.verdict && flag.signals.length > 0)
    return (
      <button
        type="button"
        onClick={onClick}
        title={`Terindikasi AI — ${flag.signals.join(" ")}`}
        className={`${pill} bg-amber-50 text-amber-700 ring-amber-200 hover:bg-amber-100`}
      >
        <Flag size={10} /> Terindikasi AI
      </button>
    );
  return (
    <button
      type="button"
      onClick={onClick}
      title={
        flag.verdict === "dismissed"
          ? "Sudah ditinjau: bukan AI"
          : "Tandai AI Detected"
      }
      className={`grid h-5 w-5 shrink-0 place-items-center rounded transition-colors hover:bg-zinc-100 ${
        flag.verdict === "dismissed"
          ? "text-teal-400 hover:text-teal-600"
          : "text-zinc-300 hover:text-zinc-600"
      }`}
    >
      <Flag size={12} />
    </button>
  );
}

function AiReviewModal({ userName, flag, onSave, onClear, onClose }) {
  const [note, setNote] = useState(flag.note ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Sukses -> parent nutup modal (unmount), jadi busy nggak perlu di-reset.
  const run = async (fn) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
    } catch (e) {
      console.error("[admin] gagal simpan review AI:", e);
      setErr(
        "Gagal menyimpan. Pastikan supabase/quiz-ai-flag.sql sudah dijalankan."
      );
      setBusy(false);
    }
  };

  const status =
    flag.verdict === "confirmed"
      ? { text: "AI Detected", cls: "bg-rose-50 text-rose-600" }
      : flag.verdict === "dismissed"
        ? { text: "Ditinjau — bukan AI", cls: "bg-teal-50 text-teal-700" }
        : { text: "Belum ditinjau", cls: "bg-zinc-100 text-zinc-500" };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-zinc-900/40 p-4 sm:p-8"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-zinc-100 px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-zinc-900">
              Tinjau dugaan AI
            </h3>
            <p className="truncate text-xs text-zinc-400">{userName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-3 p-5">
          <p className="text-xs text-zinc-500">
            Status:{" "}
            <span
              className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${status.cls}`}
            >
              {status.text}
            </span>
          </p>

          <div>
            <p className="text-xs font-semibold text-zinc-700">Sinyal otomatis</p>
            {flag.signals.length > 0 ? (
              <ul className="mt-1.5 flex flex-col gap-1 rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                {flag.signals.map((s) => (
                  <li key={s}>• {s}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-[11px] text-zinc-400">
                Nggak ada sinyal otomatis buat jawaban ini.
              </p>
            )}
            <p className="mt-1.5 text-[11px] text-zinc-400">
              Sinyal cuma petunjuk, bukan bukti — keputusan tetap di kamu.
            </p>
          </div>

          <label className="block text-xs font-semibold text-zinc-700">
            Catatan (opsional)
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Alasan / bukti yang kamu lihat…"
              className="mt-1 w-full resize-y rounded-lg border border-zinc-300 px-3 py-2 text-xs font-normal text-zinc-900 outline-none transition-colors focus:border-brand-500"
            />
          </label>

          {err && <p className="text-xs text-rose-500">{err}</p>}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => onSave("confirmed", note))}
              className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-700 disabled:opacity-50"
            >
              Tandai AI Detected
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => onSave("dismissed", note))}
              className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-50 disabled:opacity-50"
            >
              Bukan AI
            </button>
            {flag.verdict && (
              <button
                type="button"
                disabled={busy}
                onClick={() => run(onClear)}
                className="ml-auto text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-700 disabled:opacity-50"
              >
                Hapus tanda
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// "+22m 7d" = berapa lama setelah `startedIso` kejadian `iso` terjadi.
function fmtElapsed(iso, startedIso) {
  if (!iso || !startedIso) return "—";
  const sec = Math.round((new Date(iso) - new Date(startedIso)) / 1000);
  return sec < 0 ? `−${fmtDur(-sec)}` : `+${fmtDur(sec)}`;
}

function fmtClock(iso) {
  try {
    return new Date(iso)
      .toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      })
      .replace(/\./g, ":");
  } catch {
    return "—";
  }
}

const auditCell = "border border-zinc-100 px-2.5 py-1.5 align-top";

/**
 * Riwayat pengerjaan satu (user, set): tabel kejadian dari tabel audit
 * progress (supabase/quiz-progress-guard.sql) + catatan pindah tab
 * (supabase/quiz-tab-away.sql), lengkap dengan "berapa lama setelah mulai".
 * Ketuk ikon jam di kolom Waktu buat nelusurin kejadian ganjil (mis.
 * durasi 0 padahal jawaban penuh, atau jawaban masuk pas habis pindah tab).
 */
function ProgressAuditModal({ userId, setId, userName, questions, onClose }) {
  const [rows, setRows] = useState(null); // null = loading
  const [aways, setAways] = useState([]);
  const [navs, setNavs] = useState([]);
  const [showNav, setShowNav] = useState(true);
  const [failed, setFailed] = useState(false);

  const qIndex = useMemo(() => {
    const m = new Map();
    (questions ?? []).forEach((q, i) => m.set(q.id, i + 1));
    return m;
  }, [questions]);
  const qById = useMemo(() => {
    const m = new Map();
    (questions ?? []).forEach((q) => m.set(q.id, q));
    return m;
  }, [questions]);
  // Soal yang berubah tiap event UPDATE (autosave), dibanding snapshot
  // sebelumnya secara kronologis — key: audit row id.
  const diffById = useMemo(() => {
    const out = new Map();
    if (!rows) return out;
    const chrono = [...rows].reverse();
    chrono.forEach((r, i) => {
      if (r.op !== "UPDATE") return;
      out.set(r.id, diffAnswers(chrono[i - 1]?.answers, r.answers));
    });
    return out;
  }, [rows]);

  // Waktu mulai = started_at dari event INSERT (Mulai); kalau nggak ada
  // (progress lama sebelum audit), started_at paling awal yang tercatat.
  const startedAt = useMemo(() => {
    if (!rows) return null;
    const ins = rows.find((r) => r.op === "INSERT" && r.started_at);
    if (ins) return ins.started_at;
    const all = rows.map((r) => r.started_at).filter(Boolean);
    return all.length
      ? all.reduce((a, b) => (new Date(a) <= new Date(b) ? a : b))
      : null;
  }, [rows]);

  // Audit + pindah tab + buka soal digabung, terbaru dulu.
  const timeline = useMemo(() => {
    if (!rows) return null;
    return [
      ...rows.map((r) => ({ kind: "audit", id: r.id, at: r.logged_at, r })),
      ...(showNav
        ? navs.map((n) => ({ kind: "nav", id: `nav:${n.id}`, at: n.created_at, n }))
        : []),
      ...aways.map((w) => ({
        kind: "away",
        id: `away:${w.id}`,
        at: w.created_at,
        w,
      })),
    ].sort((a, b) => new Date(b.at) - new Date(a.at));
  }, [rows, aways, navs, showNav]);

  const awayTotalMs = aways.reduce((n, w) => n + w.away_ms, 0);

  useEffect(() => {
    let alive = true;
    Promise.all([
      getQuizProgressAudit(userId, setId),
      // Tabel pindah tab opsional (SQL-nya bisa belum dijalankan).
      getQuizTabAways(userId, setId).catch((err) => {
        console.warn("[admin] catatan pindah tab nggak kebaca:", err);
        return [];
      }),
      getQuizNavLog(userId, setId).catch((err) => {
        console.warn("[admin] catatan buka soal nggak kebaca:", err);
        return [];
      }),
    ])
      .then(([d, w, n]) => {
        if (!alive) return;
        setRows(d);
        setAways(w);
        setNavs(n);
      })
      .catch((err) => {
        console.error("[admin] gagal memuat audit progress:", err);
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [userId, setId]);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-zinc-900/40 p-4 sm:p-8"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-2xl border border-zinc-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-zinc-100 px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-zinc-900">
              Riwayat pengerjaan
            </h3>
            <p className="truncate text-xs text-zinc-400">
              {userName}
              {startedAt && (
                <>
                  {" · mulai "}
                  <span className="font-medium text-zinc-600">
                    {fmtDateTime(startedAt)}
                  </span>
                </>
              )}
            </p>
            {aways.length > 0 && (
              <p className="mt-0.5 text-xs font-medium text-violet-600">
                Pindah tab {aways.length}× · total pergi{" "}
                {fmtDur(awayTotalMs / 1000)}
              </p>
            )}
            {navs.length > 0 && (
              <label className="mt-1 flex w-fit cursor-pointer items-center gap-1.5 text-xs font-medium text-sky-700">
                <input
                  type="checkbox"
                  checked={showNav}
                  onChange={(e) => setShowNav(e.target.checked)}
                />
                Tampilkan perpindahan soal ({navs.length})
              </label>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
          >
            <X size={16} />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-auto p-5">
          {rows === null && !failed && (
            <div className="flex flex-col gap-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full rounded-lg" />
              ))}
            </div>
          )}
          {failed && (
            <p className="text-xs text-rose-500">
              Gagal memuat. Pastikan{" "}
              <code className="rounded bg-zinc-100 px-1 py-0.5">
                supabase/quiz-progress-guard.sql
              </code>{" "}
              udah dijalankan.
            </p>
          )}
          {timeline && timeline.length === 0 && (
            <p className="text-xs text-zinc-400">
              Belum ada riwayat (murid belum pernah mulai ngerjain set ini).
            </p>
          )}
          {timeline && timeline.length > 0 && (
            <table className="w-full min-w-[34rem] border-collapse text-left text-xs">
              <thead>
                <tr className="bg-zinc-50 text-[11px] font-semibold text-zinc-500">
                  <th className={auditCell}>Waktu</th>
                  <th className={auditCell}>Sejak mulai</th>
                  <th className={auditCell}>Kejadian</th>
                  <th className={auditCell}>Detail</th>
                </tr>
              </thead>
              <tbody>
                {timeline.map((e) => {
                  if (e.kind === "nav") {
                    const num = qIndex.get(e.n.question_id);
                    return (
                      <tr key={e.id} className="bg-sky-50/50">
                        <td className={`${auditCell} whitespace-nowrap text-zinc-600`}>
                          {fmtDateTime(e.n.created_at)}
                        </td>
                        <td
                          className={`${auditCell} whitespace-nowrap font-semibold text-sky-700`}
                        >
                          {fmtElapsed(e.n.created_at, startedAt)}
                        </td>
                        <td className={auditCell}>
                          <span className="whitespace-nowrap rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-semibold text-sky-700">
                            Buka soal
                          </span>
                        </td>
                        <td className={`${auditCell} text-zinc-600`}>
                          Soal{" "}
                          <span className="font-semibold text-zinc-800">
                            {num ?? "?"}
                          </span>
                        </td>
                      </tr>
                    );
                  }
                  if (e.kind === "away") {
                    const leftIso = new Date(
                      new Date(e.w.created_at).getTime() - e.w.away_ms
                    ).toISOString();
                    return (
                      <tr key={e.id} className="bg-violet-50/60">
                        <td className={`${auditCell} whitespace-nowrap text-zinc-600`}>
                          {fmtDateTime(e.w.created_at)}
                        </td>
                        <td
                          className={`${auditCell} whitespace-nowrap font-semibold text-violet-700`}
                        >
                          {fmtElapsed(e.w.created_at, startedAt)}
                        </td>
                        <td className={auditCell}>
                          <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700">
                            Pindah tab
                          </span>
                        </td>
                        <td className={`${auditCell} text-zinc-600`}>
                          Keluar{" "}
                          <span className="font-medium text-zinc-800">
                            {fmtClock(leftIso)}
                          </span>{" "}
                          ({fmtElapsed(leftIso, startedAt)}), balik{" "}
                          <span className="font-medium text-zinc-800">
                            {fmtClock(e.w.created_at)}
                          </span>{" "}
                          — pergi{" "}
                          <span className="font-semibold text-violet-700">
                            {fmtDur(e.w.away_ms / 1000)}
                          </span>
                        </td>
                      </tr>
                    );
                  }

                  const r = e.r;
                  const diff = diffById.get(r.id) ?? [];
                  return (
                    <tr key={e.id}>
                      <td className={`${auditCell} whitespace-nowrap text-zinc-600`}>
                        {fmtDateTime(r.logged_at)}
                      </td>
                      <td
                        className={`${auditCell} whitespace-nowrap font-semibold text-zinc-700`}
                      >
                        {fmtElapsed(r.logged_at, startedAt)}
                      </td>
                      <td className={auditCell}>
                        <span
                          className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                            AUDIT_OP_STYLE[r.op] ?? "bg-zinc-100 text-zinc-500"
                          }`}
                        >
                          {AUDIT_OP_LABEL[r.op] ?? r.op}
                        </span>
                        <p className="mt-1 text-[10px] text-zinc-400">
                          {r.actor ? "akun murid" : "sistem"}
                        </p>
                      </td>
                      <td className={`${auditCell} text-zinc-600`}>
                        {r.op === "UPDATE" && diff.length > 0 ? (
                          <ul className="flex flex-col gap-0.5">
                            {diff.map(({ qid, before, after }) => {
                              const q = qById.get(qid);
                              const num = qIndex.get(qid) ?? "?";
                              const afterLabel = answerLabel(q, after);
                              const beforeLabel = answerLabel(q, before);
                              return (
                                <li key={qid}>
                                  <span className="font-semibold text-zinc-700">
                                    Soal {num}:
                                  </span>{" "}
                                  {afterLabel == null ? (
                                    <span className="text-zinc-400">
                                      dikosongin
                                    </span>
                                  ) : beforeLabel == null ? (
                                    <span className="font-medium text-zinc-800">
                                      {afterLabel}
                                    </span>
                                  ) : (
                                    <>
                                      <span className="text-zinc-400 line-through">
                                        {beforeLabel}
                                      </span>{" "}
                                      <span className="font-medium text-zinc-800">
                                        {afterLabel}
                                      </span>
                                    </>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        ) : r.op === "INSERT" ? (
                          <span className="text-zinc-400">
                            Sesi dimulai (started_at dicatat server).
                          </span>
                        ) : r.op === "DELETE" ? (
                          <span className="text-zinc-400">
                            Progress dibersihkan — dikirim/selesai.
                          </span>
                        ) : (
                          <span className="text-zinc-300">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

// Foto coret-coretan satu attempt (dikumpulkan murid setelah submit).
function ScratchModal({ attempt, userName, onClose }) {
  const [files, setFiles] = useState(null); // null = loading
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    listScratch(attempt.id)
      .then((d) => alive && setFiles(d))
      .catch((err) => {
        console.error("[admin] gagal memuat coret-coretan:", err);
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [attempt.id]);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-zinc-900/40 p-4 sm:p-8"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-zinc-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-zinc-100 px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-zinc-900">
              Coret-coretan
            </h3>
            <p className="truncate text-xs text-zinc-400">
              {userName} · submit {fmtDateTime(attempt.created_at)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
          >
            <X size={16} />
          </button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto p-5">
          {files === null && !failed && (
            <Skeleton className="h-40 w-full rounded-lg" />
          )}
          {failed && (
            <p className="text-xs text-rose-500">
              Gagal memuat. Pastikan{" "}
              <code className="rounded bg-zinc-100 px-1 py-0.5">
                supabase/quiz-scratch.sql
              </code>{" "}
              udah dijalankan.
            </p>
          )}
          {files && files.length === 0 && (
            <p className="text-xs text-zinc-400">Belum ada foto.</p>
          )}
          {files && files.length > 0 && (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {files.map((f, i) => (
                <li key={f.id}>
                  <a
                    href={f.url ?? undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block aspect-square overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50"
                  >
                    {f.url && (
                      <img
                        src={f.url}
                        alt={`Coret-coretan ${i + 1}`}
                        className="h-full w-full object-cover"
                      />
                    )}
                  </a>
                  <p className="mt-1 text-[11px] text-zinc-400">
                    #{i + 1} · {fmtElapsed(f.created_at, attempt.created_at)}{" "}
                    setelah submit
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

const answeredOf = (ans) =>
  Object.values(ans ?? {}).filter((v) =>
    Array.isArray(v) ? v.length > 0 : v != null && v !== ""
  ).length;

function pct(score, total) {
  return total > 0 ? Math.round((score / total) * 100) : 0;
}

function avgPct(rows) {
  return rows.length
    ? Math.round(rows.reduce((s, a) => s + pct(a.score, a.total), 0) / rows.length)
    : 0;
}

function toneFor(p) {
  return p >= 70 ? "text-teal-600" : p >= 40 ? "text-amber-600" : "text-rose-600";
}

function ScorePill({ score, total }) {
  const p = pct(score, total);
  const tone =
    p >= 80
      ? "bg-teal-50 text-teal-700"
      : p >= 50
        ? "bg-amber-50 text-amber-700"
        : "bg-rose-50 text-rose-700";
  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}
    >
      {score}/{total} · {p}%
    </span>
  );
}

function RecapCard({ title, subtitle, big, onClick, cta }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex flex-col rounded-xl border border-zinc-200 bg-white p-4 text-left transition hover:border-zinc-300 hover:shadow-sm"
    >
      <p className="truncate text-sm font-bold text-zinc-900">{title}</p>
      <p className="mt-1 truncate text-xs text-zinc-400">{subtitle}</p>
      <p className="mt-3 text-2xl font-bold text-zinc-900">
        {big}
        <span className="text-sm font-semibold text-zinc-400">
          % rata-rata
        </span>
      </p>
      <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-brand-600">
        {cta}
        <ArrowRight
          size={13}
          strokeWidth={2.5}
          className="transition-transform group-hover:translate-x-0.5"
        />
      </span>
    </button>
  );
}

const th =
  "border border-zinc-100 px-2.5 py-1.5 text-xs font-semibold text-zinc-500";
const td = "border border-zinc-100 px-2.5 py-1.5";

/**
 * Modal penilaian manual satu jawaban essay: baca jawaban murid (+ jawaban
 * acuan), lalu tandai benar / salah, atau batalkan penilaian.
 */
function EssayGradeModal({ attempt, q, userName, onGrade, onClose }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const answer = attempt.answers?.[q.id];
  const current = attempt.results?.[q.id];
  const c = essayCounts(typeof answer === "string" ? answer : "");

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const grade = async (value) => {
    setBusy(true);
    setErr("");
    try {
      await onGrade(value);
    } catch (e) {
      console.error("[admin] gagal menilai essay:", e);
      setErr(
        e?.message?.includes("grade_quiz_essay")
          ? "Fungsi penilaian belum ada di database — jalankan supabase/quiz.sql dulu."
          : (e?.message ?? "Gagal menyimpan penilaian.")
      );
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-zinc-900/40 p-4 sm:p-8"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-zinc-900">Nilai jawaban essay</p>
            <p className="mt-0.5 truncate text-xs text-zinc-400">{userName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-zinc-100"
          >
            <X size={15} />
          </button>
        </div>

        <div className="mt-4 text-sm text-zinc-900">
          <Suspense fallback={<Skeleton className="h-10 w-full rounded" />}>
            <Markdown>{q.prompt}</Markdown>
          </Suspense>
        </div>

        <p className="mt-4 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
          Jawaban murid
          {!isBlankText(answer) && (
            <span className="ml-2 font-normal normal-case tracking-normal">
              {c.words} kata · {c.chars} karakter
            </span>
          )}
        </p>
        <div className="mt-1 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-zinc-200 bg-zinc-50/60 px-3 py-2 text-sm text-zinc-800">
          {isBlankText(answer) ? "(tidak dijawab)" : answer}
        </div>

        {q.answer_text && (
          <>
            <p className="mt-4 text-[11px] font-semibold uppercase tracking-wide text-teal-700">
              Jawaban acuan
            </p>
            <div className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-900">
              {q.answer_text}
            </div>
          </>
        )}

        {err && <p className="mt-3 text-xs font-medium text-rose-600">{err}</p>}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => grade(true)}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50 ${
              current === true
                ? "bg-teal-600 text-white"
                : "border border-teal-300 text-teal-700 hover:bg-teal-50"
            }`}
          >
            Benar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => grade(false)}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50 ${
              current === false
                ? "bg-rose-600 text-white"
                : "border border-rose-300 text-rose-700 hover:bg-rose-50"
            }`}
          >
            Salah
          </button>
          {current != null && (
            <button
              type="button"
              disabled={busy}
              onClick={() => grade(null)}
              className="ml-auto text-xs font-medium text-zinc-400 underline hover:text-zinc-600 disabled:opacity-50"
            >
              Batalkan penilaian
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Cell({ q, chosen, graded, onGrade, active, onEnter }) {
  const isNum = q.type === "number";
  const isEssay = q.type === "essay";
  const isTable = q.type === "table";
  const nRows = q.table_rows?.length ?? rowKeysOf(q).length;
  const blank = isNum || isEssay
    ? isBlankText(chosen)
    : isTable
      ? !Array.isArray(chosen) || chosen.every((x) => x == null)
      : toAnswerArray(chosen).length === 0;
  if (blank) {
    return (
      <td
        onMouseEnter={onEnter}
        className={`${td} text-center text-xs text-zinc-300 ${
          active ? "bg-brand-50" : "bg-zinc-50"
        }`}
      >
        –
      </td>
    );
  }
  if (isEssay) {
    const state = graded === true ? "ok" : graded === false ? "no" : "wait";
    const tone = {
      ok: "bg-teal-50 text-teal-700",
      no: "bg-rose-50 text-rose-700",
      wait: "bg-amber-50 text-amber-700",
    }[state];
    return (
      <td
        onMouseEnter={onEnter}
        className={`${td} text-center text-xs font-bold ${tone} ${
          active ? "ring-1 ring-inset ring-brand-300" : ""
        }`}
      >
        {onGrade ? (
          <button
            type="button"
            onClick={onGrade}
            title={
              state === "wait"
                ? "Belum dinilai — klik untuk membaca & menilai"
                : "Klik untuk melihat / mengubah penilaian"
            }
            className="rounded px-1 underline decoration-dotted underline-offset-2"
          >
            {state === "ok" ? "✓ Essay" : state === "no" ? "✗ Essay" : "? Essay"}
          </button>
        ) : (
          "Essay"
        )}
      </td>
    );
  }
  const ok = qCorrect(q, chosen);
  return (
    <td
      onMouseEnter={onEnter}
      title={
        isTable ? `${tableRowsRight(q, chosen)}/${nRows} baris benar` : undefined
      }
      className={`${td} text-center text-xs font-bold ${
        ok ? "bg-teal-50 text-teal-700" : "bg-rose-50 text-rose-700"
      } ${active ? "ring-1 ring-inset ring-brand-300" : ""}`}
    >
      {isNum
        ? String(chosen)
        : isTable
          ? tablePickLabel(chosen, nRows)
          : letters(chosen)}
    </td>
  );
}

/**
 * Matrix: kolom = nomor soal, baris = attempt / sesi ongoing.
 * `ongoing` = [{ user_id, started_at, answers }] — ikut dihitung di
 * "% benar" dan diwarnai bener/salah, dipisah baris "Sedang mengerjakan".
 */
function ResultTable({
  questions,
  attempts,
  ongoing = [],
  showStudent,
  usersById,
  onReset,
  resetBusyId,
  onGraded,
}) {
  // { attempt, q, userName } | null — target modal penilaian essay.
  const [gradeFor, setGradeFor] = useState(null);
  // { col, pos, maxH } — kolom yang lagi di-hover + posisi popup teks soal.
  const [hover, setHover] = useState(null);
  // { userId, setId, userName } | null — target modal riwayat progress.
  const [auditFor, setAuditFor] = useState(null);
  const ai = useAiFlags(attempts);
  const scratchCounts = useScratchCounts(attempts);
  // { attempt, userName } | null — target modal foto coret-coretan.
  const [scratchFor, setScratchFor] = useState(null);
  // { attempt, userName } | null — target modal tinjau dugaan AI.
  const [reviewFor, setReviewFor] = useState(null);
  const flagOf = (a) => {
    const review = ai.reviews.get(a.id);
    return {
      verdict: review?.verdict ?? null,
      note: review?.note ?? "",
      signals: aiSignals(a, ai.bursts.get(`${a.user_id}|${a.set_id}`) ?? 0),
    };
  };
  const enterCol = (i) => (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const W = Math.min(360, Math.max(240, vw - 16));
    const H = 320;
    const left = Math.max(
      8,
      Math.min(r.left + r.width / 2 - W / 2, vw - W - 8)
    );
    const flip = r.bottom + 8 + H > vh;
    const top = flip ? Math.max(8, r.top - 8 - H) : r.bottom + 8;
    const maxH = Math.max(120, Math.min(H, vh - top - 8));
    setHover({ col: i, pos: { left, top, width: W }, maxH });
  };
  const colProps = (i) => ({ onMouseEnter: enterCol(i) });

  const graded = [...attempts, ...ongoing];
  const stats = questions.map((q) => {
    const correct = graded.filter((a) =>
      qCorrect(q, a.answers?.[q.id], a.results?.[q.id])
    ).length;
    return graded.length ? Math.round((correct / graded.length) * 100) : 0;
  });

  const colCount =
    (showStudent ? 1 : 0) + 3 + questions.length + (onReset ? 1 : 0);

  if (graded.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-xs text-zinc-400">
        Belum ada attempt.
      </p>
    );
  }

  return (
    <div
      className="no-scrollbar overflow-x-auto"
      onMouseLeave={() => setHover(null)}
    >
      <table className="min-w-full border-collapse">
        <thead>
          <tr className="bg-zinc-50 text-left">
            {showStudent && <th className={th}>Murid</th>}
            <th className={th}>Tgl</th>
            <th className={th}>Waktu</th>
            <th className={th}>Skor</th>
            {questions.map((_, i) => (
              <th
                key={i}
                {...colProps(i)}
                className={`${th} cursor-help text-center transition-colors ${
                  hover?.col === i ? "bg-brand-500 text-white" : ""
                }`}
              >
                {i + 1}
              </th>
            ))}
            {onReset && <th className={th} />}
          </tr>
          <tr className="bg-zinc-100/70 text-left">
            <th
              className={`${th} font-bold text-zinc-600`}
              colSpan={showStudent ? 4 : 3}
              onMouseEnter={() => setHover(null)}
            >
              Kunci
            </th>
            {questions.map((q, i) => (
              <td
                key={i}
                {...colProps(i)}
                className={`${td} cursor-help text-center text-xs font-bold transition-colors ${
                  hover?.col === i
                    ? "bg-brand-100 text-brand-700"
                    : "text-zinc-600"
                }`}
              >
                {q.type === "essay"
                  ? "Essay"
                  : q.type === "number"
                    ? numKeyLabel(q)
                    : q.type === "table"
                      ? tableKeyLabel(q)
                      : letters(keyOf(q))}
              </td>
            ))}
            {onReset && <td className={td} />}
          </tr>
          <tr className="bg-white text-left">
            <th
              className={`${th} font-semibold`}
              colSpan={showStudent ? 4 : 3}
              onMouseEnter={() => setHover(null)}
            >
              % benar
            </th>
            {stats.map((s, i) => (
              <td
                key={i}
                {...colProps(i)}
                className={`${td} cursor-help text-center text-[11px] font-bold transition-colors ${toneFor(s)} ${
                  hover?.col === i ? "bg-brand-50" : ""
                }`}
              >
                {s}%
              </td>
            ))}
            {onReset && <td className={td} />}
          </tr>
        </thead>
        <tbody>
          {attempts.map((a) => {
            const u = usersById?.get(a.user_id);
            return (
              <tr key={a.id}>
                {showStudent && (
                  <td
                    className={`${td} whitespace-nowrap text-sm text-zinc-700`}
                  >
                    {u ? fullName(u) : a.user_id}
                  </td>
                )}
                <td className={`${td} whitespace-nowrap text-xs text-zinc-400`}>
                  {fmtDate(a.created_at)}
                </td>
                <td
                  className={`${td} whitespace-nowrap text-xs ${
                    a.duration_sec != null ? "text-zinc-600" : "text-zinc-300"
                  }`}
                >
                  <span className="inline-flex items-center gap-1">
                    {a.duration_sec != null ? fmtDur(a.duration_sec) : "—"}
                    <button
                      type="button"
                      onClick={() =>
                        setAuditFor({
                          userId: a.user_id,
                          setId: a.set_id,
                          userName: u ? fullName(u) : a.user_id,
                        })
                      }
                      title="Lihat riwayat pengerjaan"
                      className="grid h-5 w-5 shrink-0 place-items-center rounded text-zinc-300 transition-colors hover:bg-zinc-100 hover:text-zinc-600"
                    >
                      <History size={12} />
                    </button>
                    {(scratchCounts.get(a.id) ?? 0) > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setScratchFor({
                            attempt: a,
                            userName: u ? fullName(u) : a.user_id,
                          })
                        }
                        title="Lihat foto coret-coretan"
                        className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-bold leading-none text-sky-600 ring-1 ring-sky-200 transition-colors hover:bg-sky-50"
                      >
                        <ImageIcon size={11} /> {scratchCounts.get(a.id)}
                      </button>
                    )}
                    <AiFlagButton
                      flag={flagOf(a)}
                      onClick={() =>
                        setReviewFor({
                          attempt: a,
                          userName: u ? fullName(u) : a.user_id,
                        })
                      }
                    />
                  </span>
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  <ScorePill score={a.score} total={a.total} />
                </td>
                {questions.map((q, i) => (
                  <Cell
                    key={i}
                    q={q}
                    chosen={a.answers?.[q.id]}
                    graded={a.results?.[q.id]}
                    onGrade={
                      onGraded
                        ? () =>
                            setGradeFor({
                              attempt: a,
                              q,
                              userName: u ? fullName(u) : a.user_id,
                            })
                        : undefined
                    }
                    active={hover?.col === i}
                    onEnter={enterCol(i)}
                  />
                ))}
                {onReset && (
                  <td className={`${td} whitespace-nowrap`}>
                    <button
                      type="button"
                      onClick={() => onReset(a)}
                      disabled={resetBusyId === a.id}
                      className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2 py-1 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-50"
                    >
                      <RotateCcw size={12} /> Reset
                    </button>
                  </td>
                )}
              </tr>
            );
          })}

          {ongoing.length > 0 && (
            <tr>
              <td
                colSpan={colCount}
                className="border border-zinc-100 bg-amber-50/70 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.08em] text-amber-700"
              >
                Sedang mengerjakan · {ongoing.length}
              </td>
            </tr>
          )}
          {ongoing.map((p) => {
            const u = usersById?.get(p.user_id);
            return (
              <tr key={`prog:${p.user_id}`} className="bg-amber-50/20">
                {showStudent && (
                  <td
                    className={`${td} whitespace-nowrap text-sm text-zinc-700`}
                  >
                    {u ? fullName(u) : p.user_id}
                  </td>
                )}
                <td className={`${td} whitespace-nowrap text-xs text-amber-600`}>
                  <span className="inline-flex items-center gap-1">
                    mulai {fmtAgo(p.started_at)}
                    <button
                      type="button"
                      onClick={() =>
                        setAuditFor({
                          userId: p.user_id,
                          setId: p.set_id,
                          userName: u ? fullName(u) : p.user_id,
                        })
                      }
                      title="Lihat riwayat pengerjaan"
                      className="grid h-5 w-5 shrink-0 place-items-center rounded text-amber-400 transition-colors hover:bg-amber-100 hover:text-amber-700"
                    >
                      <History size={12} />
                    </button>
                  </span>
                </td>
                <td className={`${td} whitespace-nowrap text-xs text-zinc-300`}>
                  —
                </td>
                <td
                  className={`${td} whitespace-nowrap text-xs font-medium text-zinc-500`}
                >
                  {answeredOf(p.answers)}/{questions.length}
                </td>
                {questions.map((q, i) => (
                  <Cell
                    key={i}
                    q={q}
                    chosen={p.answers?.[q.id]}
                    active={hover?.col === i}
                    onEnter={enterCol(i)}
                  />
                ))}
                {onReset && <td className={td} />}
              </tr>
            );
          })}
        </tbody>
      </table>

      {hover && questions[hover.col] && (
        <div
          className="pointer-events-none fixed z-50 rounded-lg border border-zinc-200 bg-white p-3 shadow-xl"
          style={hover.pos}
        >
          <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-zinc-400">
            Soal {hover.col + 1}
          </p>
          <div
            className="overflow-auto text-xs leading-relaxed text-zinc-700 [&_.katex-display]:my-1.5 [&_.katex-display]:text-left"
            style={{ maxHeight: hover.maxH }}
          >
            {questions[hover.col].prompt ? (
              <Suspense
                fallback={<span className="text-zinc-300">memuat…</span>}
              >
                <Markdown className="text-zinc-700">
                  {questions[hover.col].prompt}
                </Markdown>
              </Suspense>
            ) : (
              <span className="text-zinc-300">(soal tanpa teks)</span>
            )}
          </div>
        </div>
      )}

      {auditFor && (
        <ProgressAuditModal
          userId={auditFor.userId}
          setId={auditFor.setId}
          userName={auditFor.userName}
          questions={questions}
          onClose={() => setAuditFor(null)}
        />
      )}

      {scratchFor && (
        <ScratchModal
          attempt={scratchFor.attempt}
          userName={scratchFor.userName}
          onClose={() => setScratchFor(null)}
        />
      )}

      {reviewFor && (
        <AiReviewModal
          userName={reviewFor.userName}
          flag={flagOf(reviewFor.attempt)}
          onSave={async (verdict, note) => {
            const review = await setQuizAiReview(
              reviewFor.attempt.id,
              verdict,
              note
            );
            ai.setReview(reviewFor.attempt.id, review);
            setReviewFor(null);
          }}
          onClear={async () => {
            await clearQuizAiReview(reviewFor.attempt.id);
            ai.setReview(reviewFor.attempt.id, null);
            setReviewFor(null);
          }}
          onClose={() => setReviewFor(null)}
        />
      )}

      {gradeFor && (
        <EssayGradeModal
          attempt={gradeFor.attempt}
          q={gradeFor.q}
          userName={gradeFor.userName}
          onGrade={async (value) => {
            const res = await gradeEssay(
              gradeFor.attempt.id,
              gradeFor.q.id,
              value
            );
            onGraded?.(gradeFor.attempt.id, res);
            setGradeFor(null);
          }}
          onClose={() => setGradeFor(null)}
        />
      )}
    </div>
  );
}

function PlainRows({ attempts, usersById, showStudent }) {
  return (
    <ul className="divide-y divide-zinc-100">
      {attempts.map((a) => {
        const u = usersById?.get(a.user_id);
        return (
          <li
            key={a.id}
            className="flex items-center justify-between gap-3 px-4 py-2"
          >
            <span className="min-w-0 flex-1 truncate text-sm text-zinc-700">
              {showStudent ? (u ? fullName(u) : a.user_id) : fmtDate(a.created_at)}
            </span>
            {showStudent && (
              <span className="shrink-0 text-xs text-zinc-400">
                {fmtDate(a.created_at)}
              </span>
            )}
            {a.duration_sec != null && (
              <span className="shrink-0 text-xs font-medium text-zinc-500">
                {fmtDur(a.duration_sec)}
              </span>
            )}
            <ScorePill score={a.score} total={a.total} />
          </li>
        );
      })}
    </ul>
  );
}

const optLetter = (i) => String.fromCharCode(65 + i);

/**
 * Analisis butir soal: tiap soal diranking dari % benar terendah, plus
 * sebaran jawaban (berapa % yang milih tiap opsi + yang ngosongin).
 * Cuma pakai attempt yang udah submit — sesi ongoing nggak dihitung.
 */
function QuestionAnalytics({ questions, attempts }) {
  const rows = useMemo(() => {
    const n = attempts.length;
    return questions
      .map((q, idx) => {
        const isNum = q.type === "number";
        const isEssay = q.type === "essay";
        const isTable = q.type === "table";
        const keyArr = keyOf(q);
        const opts = (q.options ?? []).map(() => 0);
        const numDist = new Map(); // jawaban -> count (soal isian angka)
        const tRows = isTable ? (q.table_rows ?? []) : [];
        const tRowRight = tRows.map(() => 0); // baris benar per baris (tabel)
        let correct = 0;
        let blank = 0;
        let essayPending = 0; // essay terjawab tapi belum dinilai
        for (const a of attempts) {
          const raw = a.answers?.[q.id];
          if (isEssay) {
            if (isBlankText(raw)) {
              blank += 1;
              continue;
            }
            const g = a.results?.[q.id];
            if (g === true) correct += 1;
            else if (g == null) essayPending += 1;
            continue;
          }
          if (isNum) {
            const s = raw == null ? "" : String(raw).trim();
            if (s === "") {
              blank += 1;
              continue;
            }
            if (qCorrect(q, raw)) correct += 1;
            numDist.set(s, (numDist.get(s) ?? 0) + 1);
            continue;
          }
          if (isTable) {
            if (!Array.isArray(raw) || raw.every((x) => x == null)) {
              blank += 1;
              continue;
            }
            if (qCorrect(q, raw)) correct += 1;
            const rk = rowKeysOf(q);
            rk.forEach((k, ri) => {
              if (Number(raw[ri]) === k) tRowRight[ri] += 1;
            });
            continue;
          }
          const picked = toAnswerArray(raw);
          if (picked.length === 0) {
            blank += 1;
            continue;
          }
          if (sameAnswerSet(picked, keyArr)) correct += 1;
          for (const oi of picked)
            if (oi >= 0 && oi < opts.length) opts[oi] += 1;
        }
        const tAnswered = n - blank;
        return {
          id: q.id,
          num: idx + 1,
          isNum,
          isEssay,
          essayPending,
          isTable,
          prompt: (q.prompt ?? "").trim(),
          options: q.options ?? [],
          keyArr,
          numKey: isNum ? numKeyLabel(q) : null,
          numDist: [...numDist.entries()]
            .map(([val, c]) => [val, c, qCorrect(q, val)])
            .sort((a, b) => b[1] - a[1]),
          tableRows: isTable
            ? tRows.map((text, ri) => ({
                text: String(text ?? "").trim(),
                pct: tAnswered
                  ? Math.round((tRowRight[ri] / tAnswered) * 100)
                  : 0,
              }))
            : [],
          n,
          correct,
          blank,
          opts,
          pct: n ? Math.round((correct / n) * 100) : 0,
        };
      })
      .sort((a, b) => a.pct - b.pct || a.num - b.num);
  }, [questions, attempts]);

  if (attempts.length === 0 || questions.length === 0) return null;

  return (
    <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
      <div className="border-b border-zinc-100 px-4 py-3">
        <p className="text-sm font-bold text-zinc-900">Analisis butir soal</p>
        <p className="mt-0.5 text-xs text-zinc-400">
          Diurut dari soal tersulit · {attempts.length} attempt selesai
        </p>
      </div>
      <ul className="divide-y divide-zinc-100">
        {rows.map((r) => (
          <li
            key={r.id}
            className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:gap-4"
          >
            <div className="flex min-w-0 items-start gap-2 sm:w-[44%]">
              <span className="mt-px inline-flex h-5 shrink-0 items-center rounded-md bg-zinc-100 px-1.5 text-[11px] font-bold text-zinc-500">
                #{r.num}
              </span>
              {r.prompt ? (
                <Suspense
                  fallback={<span className="text-xs text-zinc-300">…</span>}
                >
                  <div className="scroll-slim min-w-0 flex-1 overflow-auto text-xs leading-relaxed [&_.katex-display]:my-1.5 [&_.katex-display]:text-left">
                    <Markdown className="text-zinc-600">{r.prompt}</Markdown>
                  </div>
                </Suspense>
              ) : (
                <p className="text-xs text-zinc-300">(tanpa teks)</p>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="mb-1.5 flex items-baseline gap-2">
                <span className={`text-sm font-bold ${toneFor(r.pct)}`}>
                  {r.pct}%
                </span>
                <span className="text-[11px] text-zinc-400">
                  {r.correct}/{r.n} benar
                  {r.blank > 0 && ` · ${r.blank} kosong`}
                </span>
              </div>
              {r.isEssay ? (
                <p className="text-[11px] text-zinc-500">
                  Essay dinilai manual.
                  {r.essayPending > 0 ? (
                    <span className="ml-1 font-semibold text-amber-600">
                      {r.essayPending} jawaban belum dinilai
                    </span>
                  ) : (
                    <span className="ml-1 text-zinc-400">
                      Semua jawaban sudah dinilai.
                    </span>
                  )}
                </p>
              ) : r.isTable ? (
                <div className="flex flex-col gap-1.5">
                  <p className="text-[11px] text-zinc-400">
                    % benar per baris (dari yang menjawab)
                  </p>
                  {r.tableRows.map((row, ri) => (
                    <div key={ri}>
                      <div className="flex items-baseline gap-1.5 text-[11px]">
                        <span className="min-w-0 flex-1 truncate text-zinc-600">
                          {row.text || `Baris ${ri + 1}`}
                        </span>
                        <span className="shrink-0 tabular-nums text-zinc-400">
                          {row.pct}%
                        </span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-zinc-100">
                        <div
                          className={`h-full rounded-full ${
                            row.pct >= 70
                              ? "bg-teal-500"
                              : row.pct >= 40
                                ? "bg-amber-400"
                                : "bg-rose-400"
                          }`}
                          style={{ width: `${row.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : r.isNum ? (
                <div className="flex flex-col gap-2">
                  <p className="text-[11px] text-zinc-500">
                    Kunci:{" "}
                    <span className="font-bold text-teal-700">{r.numKey}</span>
                  </p>
                  {r.numDist.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {r.numDist.map(([val, c, isKey]) => (
                        <span
                          key={val}
                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] tabular-nums ${
                            isKey
                              ? "border-teal-300 bg-teal-50 font-medium text-teal-700"
                              : "border-zinc-200 bg-zinc-50 text-zinc-500"
                          }`}
                        >
                          {val}
                          <span className="text-zinc-400">×{c}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
              <div className="flex flex-col gap-2.5">
                {r.options.map((opt, oi) => {
                  const isKey = r.keyArr.includes(oi);
                  const c = r.opts[oi] ?? 0;
                  const p = r.n ? Math.round((c / r.n) * 100) : 0;
                  return (
                    <div key={oi}>
                      <div className="flex items-baseline gap-1.5 text-[11px]">
                        <span
                          className={`shrink-0 font-bold ${
                            isKey ? "text-teal-600" : "text-zinc-400"
                          }`}
                        >
                          {optLetter(oi)}
                        </span>
                        <span
                          className={`min-w-0 flex-1 ${
                            isKey
                              ? "font-medium text-teal-700"
                              : "text-zinc-600"
                          }`}
                        >
                          <Markdown inline>{opt || "—"}</Markdown>
                        </span>
                        {isKey && (
                          <Check
                            size={13}
                            strokeWidth={3}
                            className="shrink-0 translate-y-0.5 text-teal-600"
                          />
                        )}
                        <span className="shrink-0 tabular-nums text-zinc-400">
                          {p}%
                        </span>
                      </div>
                      <div className="ml-4 mt-1 h-2 overflow-hidden rounded-full bg-zinc-100">
                        <div
                          className={`h-full rounded-full ${
                            isKey ? "bg-teal-500" : "bg-zinc-300"
                          }`}
                          style={{ width: `${p}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function BackLink({ children, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-800"
    >
      <ArrowLeft size={14} /> {children}
    </button>
  );
}

/**
 * Detail satu set: header + tab "Jawaban per murid" (matrix) vs
 * "Analisis butir soal". Cuma satu panel kelihatan biar nggak sesak.
 */
function SetDetail({
  title,
  stat,
  rows,
  detail,
  ongoing,
  usersById,
  onBack,
  onReset,
  resetBusyId,
  onGraded,
}) {
  const [tab, setTab] = useState("matrix"); // matrix | butir
  const hasQ = (detail?.questions?.length ?? 0) > 0;
  const canButir = hasQ && rows.length > 0;
  const active = tab === "butir" && canButir ? "butir" : "matrix";

  return (
    <div className="flex flex-col gap-3">
      <BackLink onClick={onBack}>Semua set</BackLink>
      <div>
        <h2 className="text-sm font-bold text-zinc-900">
          Analisis Set Soal — {title}
        </h2>
        <p className="mt-0.5 text-xs text-zinc-400">
          {stat
            ? `${stat.students} murid · ${stat.attempts} attempt · rata-rata ${stat.avgPct}%`
            : "Belum ada yang submit."}
          {ongoing.length > 0 && ` · ${ongoing.length} lagi ngerjain`}
        </p>
      </div>

      {canButir && (
        <div className="inline-flex w-fit rounded-lg border border-zinc-200 bg-white p-0.5 text-xs font-semibold">
          {[
            ["matrix", "Jawaban per murid"],
            ["butir", "Analisis butir soal"],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-md px-3 py-1.5 transition-colors ${
                active === key
                  ? "bg-brand-500 text-white"
                  : "text-zinc-500 hover:text-zinc-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {active === "butir" ? (
        <QuestionAnalytics questions={detail.questions} attempts={rows} />
      ) : (
        <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
          {hasQ ? (
            <ResultTable
              questions={detail.questions}
              attempts={rows}
              ongoing={ongoing}
              usersById={usersById}
              showStudent
              onReset={onReset}
              resetBusyId={resetBusyId}
              onGraded={onGraded}
            />
          ) : (
            <PlainRows attempts={rows} usersById={usersById} showStudent />
          )}
        </div>
      )}
    </div>
  );
}

export default function AdminQuizResultsPage() {
  const [view, setView] = useState("set"); // set | user
  const [q, setQ] = useState("");
  const [selSet, setSelSet] = useState(null); // sid | null
  const [selUser, setSelUser] = useState(null); // uid | null
  const [resetBusyId, setResetBusyId] = useState(null);
  const [data, setData] = useState({ status: "loading" });

  // Setelah admin menilai essay: pakai results & skor terbaru dari server.
  const handleGraded = (attemptId, { results, score }) =>
    setData((d) => ({
      ...d,
      attempts: d.attempts.map((a) =>
        a.id === attemptId ? { ...a, results, score } : a
      ),
    }));

  const handleReset = async (attempt) => {
    const u = data.users?.find((x) => x.id === attempt.user_id);
    const who = u ? fullName(u) : attempt.user_id;
    if (
      !window.confirm(
        `Reset attempt ${who}? Dia bisa ngerjain set ini dari awal lagi.`
      )
    )
      return;
    setResetBusyId(attempt.id);
    try {
      await deleteAttempt(attempt.id);
      setData((d) => ({
        ...d,
        attempts: d.attempts.filter((a) => a.id !== attempt.id),
      }));
    } catch (err) {
      window.alert(`Gagal reset: ${err?.message ?? err}`);
    } finally {
      setResetBusyId(null);
    }
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [sets, users, attempts, progressRaw] = await Promise.all([
          getQuestionSets(),
          getUsers(),
          getAllAttempts(),
          getAllQuizProgress().catch(() => []),
        ]);
        const setIds = [
          ...new Set(
            [
              ...attempts.map((a) => a.set_id),
              ...progressRaw.map((p) => p.set_id),
            ].filter(Boolean)
          ),
        ];
        const details = await Promise.all(
          setIds.map((id) => getQuestionSetAdmin(id).catch(() => null))
        );
        if (!alive) return;
        const setDetail = new Map();
        setIds.forEach((id, i) => setDetail.set(id, details[i]));
        // Buang yang sebenernya udah submit (baris progress nyasar).
        const done = new Set(
          attempts.map((a) => `${a.user_id}|${a.set_id}`)
        );
        const progress = progressRaw
          .filter((p) => !done.has(`${p.user_id}|${p.set_id}`))
          .sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
        setData({ status: "ready", sets, users, attempts, setDetail, progress });
      } catch (err) {
        console.error("[admin] gagal memuat hasil soal:", err);
        if (alive) setData({ status: "error" });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Auto-refresh data yang berubah cepat (attempt baru + sesi ongoing).
  // Cuma 2 query ringan, tiap 15 dtk, pas tab aktif — sisanya nggak dimuat ulang.
  useEffect(() => {
    if (data.status !== "ready") return;
    let alive = true;
    const tick = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const [attempts, progressRaw] = await Promise.all([
          getAllAttempts(),
          getAllQuizProgress().catch(() => []),
        ]);
        if (!alive) return;
        const done = new Set(attempts.map((a) => `${a.user_id}|${a.set_id}`));
        const progress = progressRaw
          .filter((p) => !done.has(`${p.user_id}|${p.set_id}`))
          .sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
        setData((d) =>
          d.status === "ready" ? { ...d, attempts, progress } : d
        );
      } catch {
        /* diem — coba lagi tick berikutnya */
      }
    };
    const id = setInterval(tick, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [data.status]);

  const model = useMemo(() => {
    if (data.status !== "ready") return null;
    const usersById = new Map(data.users.map((u) => [u.id, u]));
    const setsById = new Map(data.sets.map((s) => [s.id, s]));
    const titleOf = (sid) => setsById.get(sid)?.title ?? "(set dihapus)";

    const bySet = new Map();
    const byUser = new Map();
    const byUserSet = new Map();
    for (const a of data.attempts) {
      const sk = a.set_id ?? "—";
      if (!bySet.has(sk)) bySet.set(sk, []);
      bySet.get(sk).push(a);
      if (!byUser.has(a.user_id)) byUser.set(a.user_id, []);
      byUser.get(a.user_id).push(a);
      const uk = `${a.user_id}|${sk}`;
      if (!byUserSet.has(uk)) byUserSet.set(uk, []);
      byUserSet.get(uk).push(a);
    }

    const setStats = new Map();
    for (const [sid, rows] of bySet) {
      setStats.set(sid, {
        title: titleOf(sid),
        students: new Set(rows.map((a) => a.user_id)).size,
        attempts: rows.length,
        avgPct: avgPct(rows),
      });
    }
    const userStats = new Map();
    for (const [uid, rows] of byUser) {
      userStats.set(uid, {
        setCount: new Set(rows.map((a) => a.set_id ?? "—")).size,
        attempts: rows.length,
        avgPct: avgPct(rows),
      });
    }

    return {
      usersById,
      setsById,
      titleOf,
      bySet,
      byUser,
      byUserSet,
      setStats,
      userStats,
      studentCount: byUser.size,
    };
  }, [data]);

  const needle = q.trim().toLowerCase();
  const switchView = (key) => {
    setView(key);
    setSelSet(null);
    setSelUser(null);
  };

  const inDetail =
    (view === "set" && selSet) || (view === "user" && selUser);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-zinc-900">
          Hasil Soal
        </h1>
        <p className="mt-1 text-xs text-zinc-400">
          Rekap latihan soal. Klik kartu buat lihat jawaban per nomor. Data
          diperbarui otomatis tiap 15 detik.
        </p>
      </div>

      {data.status === "loading" && (
        <div className="grid gap-3 sm:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full rounded-xl" />
          ))}
        </div>
      )}

      {data.status === "error" && (
        <p className="rounded-xl border border-dashed border-rose-300 bg-white px-6 py-8 text-center text-sm text-rose-500">
          Gagal memuat hasil soal.
        </p>
      )}

      {data.status === "ready" && (
        <>
          {!inDetail && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-lg border border-zinc-200 bg-white p-0.5 text-xs font-semibold">
                {[
                  ["set", "Per set"],
                  ["user", "Per murid"],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => switchView(key)}
                    className={`rounded-md px-3 py-1.5 transition-colors ${
                      view === key
                        ? "bg-brand-500 text-white"
                        : "text-zinc-500 hover:text-zinc-800"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <label className="relative flex-1 sm:max-w-xs">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
                />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={view === "set" ? "Cari set…" : "Cari murid…"}
                  className="w-full rounded-lg border border-zinc-300 py-2 pl-8 pr-3 text-sm text-zinc-900 outline-none transition-colors focus:border-brand-500"
                />
              </label>
            </div>
          )}

          {data.attempts.length === 0 && data.progress.length === 0 && (
            <p className="rounded-xl border border-dashed border-zinc-300 bg-white px-6 py-10 text-center text-sm text-zinc-400">
              Belum ada murid yang mengerjakan latihan soal.
            </p>
          )}

          {/* ── Per set: kartu ── */}
          {view === "set" &&
            !selSet &&
            (data.attempts.length > 0 || data.progress.length > 0) &&
            (() => {
              const ongoingBySet = new Map();
              for (const p of data.progress) {
                ongoingBySet.set(
                  p.set_id,
                  (ongoingBySet.get(p.set_id) ?? 0) + 1
                );
              }
              const cards = [
                ...[...model.setStats.entries()].map(([sid, s]) => ({
                  sid,
                  title: s.title,
                  students: s.students,
                  attempts: s.attempts,
                  avgPct: s.avgPct,
                  ongoing: ongoingBySet.get(sid) ?? 0,
                })),
                ...[...ongoingBySet.keys()]
                  .filter((sid) => !model.setStats.has(sid))
                  .map((sid) => ({
                    sid,
                    title: model.titleOf(sid),
                    students: 0,
                    attempts: 0,
                    avgPct: 0,
                    ongoing: ongoingBySet.get(sid),
                  })),
              ];
              return (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {cards
                    .filter((c) => c.title.toLowerCase().includes(needle))
                    .sort((a, b) => a.title.localeCompare(b.title))
                    .map((c) => (
                      <RecapCard
                        key={c.sid}
                        title={c.title}
                        subtitle={
                          (c.attempts > 0
                            ? `${c.students} murid · ${c.attempts} attempt`
                            : "belum ada yang submit") +
                          (c.ongoing ? ` · ${c.ongoing} lagi ngerjain` : "")
                        }
                        big={c.avgPct}
                        cta="Analisis Set Soal"
                        onClick={() => setSelSet(c.sid)}
                      />
                    ))}
                </div>
              );
            })()}

          {/* ── Per set: detail ── */}
          {view === "set" &&
            selSet &&
            (() => {
              const rows = model.bySet.get(selSet) ?? [];
              const detail = data.setDetail.get(selSet);
              const s = model.setStats.get(selSet);
              const doneUsers = new Set(rows.map((a) => a.user_id));
              const ongoing = data.progress.filter(
                (p) => p.set_id === selSet && !doneUsers.has(p.user_id)
              );
              return (
                <SetDetail
                  key={selSet}
                  title={model.titleOf(selSet)}
                  stat={s}
                  rows={rows}
                  detail={detail}
                  ongoing={ongoing}
                  usersById={model.usersById}
                  onBack={() => setSelSet(null)}
                  onReset={handleReset}
                  resetBusyId={resetBusyId}
                  onGraded={handleGraded}
                />
              );
            })()}

          {/* ── Per murid: kartu ── */}
          {view === "user" && !selUser && data.attempts.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[...model.userStats.entries()]
                .map(([uid, s]) => ({ uid, s, u: model.usersById.get(uid) }))
                .filter(
                  ({ u, uid }) =>
                    (u ? fullName(u) : uid).toLowerCase().includes(needle) ||
                    (u?.email ?? "").toLowerCase().includes(needle)
                )
                .sort((a, b) =>
                  (a.u ? fullName(a.u) : a.uid).localeCompare(
                    b.u ? fullName(b.u) : b.uid
                  )
                )
                .map(({ uid, s, u }) => (
                  <RecapCard
                    key={uid}
                    title={u ? fullName(u) : uid}
                    subtitle={`${s.setCount} set · ${s.attempts} attempt`}
                    big={s.avgPct}
                    cta="Analisis Murid"
                    onClick={() => setSelUser(uid)}
                  />
                ))}
            </div>
          )}

          {/* ── Per murid: detail (rekap per set-nya dia) ── */}
          {view === "user" &&
            selUser &&
            (() => {
              const u = model.usersById.get(selUser);
              const s = model.userStats.get(selUser);
              const sets = [...model.byUserSet.entries()]
                .filter(([k]) => k.startsWith(`${selUser}|`))
                .map(([k, rows]) => {
                  const sid = k.slice(selUser.length + 1);
                  return {
                    sid,
                    rows,
                    detail: data.setDetail.get(sid),
                    title: model.titleOf(sid),
                  };
                })
                .sort((a, b) => a.title.localeCompare(b.title));
              return (
                <div className="flex flex-col gap-3">
                  <BackLink onClick={() => setSelUser(null)}>
                    Semua murid
                  </BackLink>
                  <div>
                    <h2 className="text-sm font-bold text-zinc-900">
                      Analisis Murid — {u ? fullName(u) : selUser}
                    </h2>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      {u?.email ? `${u.email} · ` : ""}
                      {s?.setCount} set · {s?.attempts} attempt · rata-rata{" "}
                      {s?.avgPct}%
                    </p>
                  </div>
                  {sets.map(({ sid, rows, detail, title }) => (
                    <div
                      key={sid}
                      className="overflow-hidden rounded-xl border border-zinc-200 bg-white"
                    >
                      <div className="flex items-center justify-between gap-3 border-b border-zinc-100 px-4 py-2.5">
                        <p className="min-w-0 truncate text-sm font-bold text-zinc-900">
                          {title}
                        </p>
                        <span className="shrink-0 text-xs font-semibold text-zinc-500">
                          rata-rata {avgPct(rows)}% · {rows.length} attempt
                        </span>
                      </div>
                      {detail?.questions?.length ? (
                        <ResultTable
                          questions={detail.questions}
                          attempts={rows}
                          usersById={model.usersById}
                          onReset={handleReset}
                          resetBusyId={resetBusyId}
                          onGraded={handleGraded}
                        />
                      ) : (
                        <PlainRows
                          attempts={rows}
                          usersById={model.usersById}
                        />
                      )}
                    </div>
                  ))}
                </div>
              );
            })()}
        </>
      )}
    </div>
  );
}
