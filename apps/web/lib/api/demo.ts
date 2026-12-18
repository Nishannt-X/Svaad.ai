/**
 * Demo adapter. Accounts, drafts, purchases and "cooked it" marks live in
 * this browser's storage. The sample archive is fictional. Purchases are
 * demo transactions; no money moves.
 */
import { UpdateFeedbackThemeRequest, type Feedback, type HealthTag, type RecipeLedger } from "@svaad/contracts";
import { applyCookAnswer, buildDigest, feedbackRepeat, prepareFeedback, publicDigest, type FeedbackState } from "@svaad/contracts/feedback";
import {
  PAYOUT_SHARE,
  type Book,
  type EarningsView,
  type PurchaseRecord,
  type User,
} from "../model";
import { healthOf, localNutrition, localUnderstanding } from "../health";
import { cookById, cooks, samples } from "../seeds";
import { load, save, uid } from "./store";
import type { KitchenClient, ListingFilter } from "./types";

type Account = User & { salt: string; verifier: string };

async function verifier(password: string, salt: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(salt), iterations: 120000, hash: "SHA-256" },
    key,
    256,
  );
  return Array.from(new Uint8Array(bits), (n) => n.toString(16).padStart(2, "0")).join("");
}

const own = () => load<Book[]>("books", []);
const allPurchases = () => load<PurchaseRecord[]>("purchases", []);
const cookedMarks = () => load<Record<string, number>>("cooked", {});

function withAccess(b: Book, user: User | null): Book {
  const uidOf = user?.demoCookId || user?.id || "guest";
  const owner = b.ownerId === uidOf;
  const buyer =
    !!user && allPurchases().some((p) => p.buyerId === user.id && p.bookId === b.id);
  const access = owner ? "owner" : buyer ? "buyer" : "viewer";
  const extra = cookedMarks()[b.id] || 0;
  return {
    ...b,
    access,
    unlocked: owner || buyer || b.price === 0,
    cookedCount: b.cookedCount + extra,
    salesCount:
      b.salesCount + allPurchases().filter((p) => p.bookId === b.id && p.amount > 0).length,
  };
}

function everything(user: User | null): Book[] {
  const archive = samples.map((b) => {
    const ledger = load<RecipeLedger | null>(`sample-ledger.${b.id}`, null);
    return ledger ? { ...b, ledger, health: undefined } : b;
  });
  return [...archive, ...own()].map((b) => withAccess(b, user));
}

type LocalFeedback = { buyerId: string; item: Feedback };

function demoFeedback(book: Book) {
  const id = book.id;
  const entries = load<LocalFeedback[]>(`feedback.${id}`, []);
  const state = load<FeedbackState>(`feedback-state.${id}`, { recipeId: id, decisions: {} });
  const items = entries.map((entry) => entry.item);
  if (book.sample && id === "leela-dal-tadka") {
    const sample = [
      { ingredientId: id + "-i4", text: "How much salt should I start with?" },
      { ingredientId: id + "-i4", text: "How much salt should I start with?" },
      { stepId: id + "-s2", text: "Should I mash the dal while it is still hot?" },
    ];
    sample.forEach((input, n) => items.push(prepareFeedback(book.ledger, { ...input, kind: "question" }, `sample-${n}`, "2026-11-04T12:00:00.000Z")));
  }
  return { entries, state, digest: publicDigest(buildDigest(id, items, book.ledger, state, null)) };
}

/** Seeded, repeatable sales history so sample cooks have a real-looking chart. */
function sampleHistory(cookId: string): PurchaseRecord[] {
  const out: PurchaseRecord[] = [];
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  for (const b of samples.filter((s) => s.cookId === cookId && s.price > 0)) {
    let seed = [...b.id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
    const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) % 1000) / 1000;
    for (let i = 0; i < Math.min(b.salesCount, 90); i++) {
      // Sales lean towards recent days, as a book finds readers.
      const daysAgo = Math.floor(Math.pow(rand(), 1.6) * 45);
      const at = new Date(today.getTime() - daysAgo * 86400000);
      out.push({
        id: `${b.id}-h${i}`,
        bookId: b.id,
        listingId: b.listingId,
        buyerId: "reader-" + Math.floor(rand() * 400),
        cookId,
        title: b.ledger.dish.name,
        amount: b.price,
        at: at.toISOString(),
      });
    }
  }
  return out;
}

export function earningsFrom(sales: PurchaseRecord[], books: Book[]): EarningsView {
  const paid = sales.filter((s) => s.amount > 0);
  const total = paid.reduce((a, s) => a + s.amount, 0);
  const byBook = books
    .map((b) => {
      const mine = paid.filter((s) => s.bookId === b.id);
      return {
        bookId: b.id,
        title: b.ledger.dish.name,
        sales: mine.length,
        total: mine.reduce((a, s) => a + s.amount, 0),
      };
    })
    .filter((x) => x.sales > 0)
    .sort((a, b) => b.total - a.total);
  const daily: EarningsView["daily"] = [];
  const now = new Date();
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    const key = d.toISOString().slice(0, 10);
    const day = paid.filter((s) => s.at.slice(0, 10) === key);
    daily.push({ day: key, total: day.reduce((a, s) => a + s.amount, 0), sales: day.length });
  }
  return {
    totalInr: total,
    payoutInr: Math.round(total * PAYOUT_SHARE),
    salesCount: paid.length,
    byBook,
    daily,
    recent: [...paid].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12),
  };
}

function filterBooks(list: Book[], f: ListingFilter = {}) {
  const q = f.q?.trim().toLowerCase();
  let out = list.filter((b) => b.visibility === "public" && b.ledger.status === "complete");
  if (q)
    out = out.filter((b) =>
      [
        b.ledger.dish.name.en,
        b.ledger.dish.name.hi,
        b.cookName.en,
        b.cookName.hi,
        b.region.en,
        b.region.hi,
        b.category.en,
        ...b.ledger.ingredients.map((i) => i.name.en),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  if (f.region) out = out.filter((b) => b.region.en === f.region);
  if (f.category) out = out.filter((b) => b.ledger.dish.category === f.category);
  if (f.diet) out = out.filter((b) => b.ledger.dish.diet === f.diet);
  if (f.free) out = out.filter((b) => b.price === 0);
  if (f.health) out = out.filter((b) => healthOf(b)?.tags.includes(f.health as HealthTag));
  const sort = f.sort || "popular";
  out.sort((a, b) =>
    sort === "new"
      ? (b.publishedAt || "").localeCompare(a.publishedAt || "")
      : sort === "price_asc"
        ? a.price - b.price
        : sort === "price_desc"
          ? b.price - a.price
          : b.cookedCount - a.cookedCount,
  );
  return out;
}

export const demoClient: KitchenClient = {
  kind: "demo",
  async authMode() {
    return "demo";
  },
  current() {
    return load<User | null>("user", null);
  },
  async signUp(input) {
    const email = input.email.trim().toLowerCase();
    const accounts = load<Account[]>("accounts", []);
    if (accounts.some((a) => a.email === email))
      throw Error("This email already has an account · इस ईमेल से खाता पहले से है");
    const salt = uid();
    const account: Account = {
      id: "u-" + uid().slice(0, 8),
      email,
      name: input.name.trim() || email.split("@")[0],
      role: input.role,
      lang: input.lang,
      elderName: input.elderName,
      onboarded: false,
      salt,
      verifier: await verifier(input.password, salt),
    };
    save("accounts", [...accounts, account]);
    return this.signIn(email, input.password);
  },
  async signIn(emailRaw, password) {
    const email = emailRaw.trim().toLowerCase();
    const a = load<Account[]>("accounts", []).find((x) => x.email === email);
    if (!a || a.verifier !== (await verifier(password, a.salt)))
      throw Error("Email or password does not match · ईमेल या पासवर्ड मेल नहीं खाता");
    const { salt: _s, verifier: _v, ...user } = a;
    void _s;
    void _v;
    // A draft recorded before signing in becomes this cook's.
    const books = own();
    if (books.some((b) => b.ownerId === "guest"))
      save(
        "books",
        books.map((b) =>
          b.ownerId === "guest"
            ? {
                ...b,
                ownerId: user.id,
                cookId: user.id,
                cookName: { en: user.name, hi: user.name },
              }
            : b,
        ),
      );
    save("user", user);
    return user;
  },
  async signInAsCook(cookId) {
    const c = cookById(cookId);
    if (!c) throw Error("Unknown cook");
    const user: User = {
      id: "demo-" + cookId,
      demoCookId: cookId,
      name: c.name.en,
      email: cookId + "@sample.svaad",
      role: "cook",
      lang: "hi",
      onboarded: true,
    };
    save("user", user);
    return user;
  },
  signOut() {
    save("user", null);
  },
  async updateProfile(patch) {
    const user = { ...this.current()!, ...patch };
    save("user", user);
    const accounts = load<Account[]>("accounts", []);
    save(
      "accounts",
      accounts.map((a) => (a.id === user.id ? { ...a, ...patch } : a)),
    );
    return user;
  },

  async listings(filter) {
    return filterBooks(everything(this.current()), filter);
  },
  async book(id) {
    return everything(this.current()).find((b) => b.id === id) || null;
  },
  async myBooks() {
    const u = this.current();
    const mine = u?.demoCookId || u?.id || "guest";
    return everything(u).filter((b) => b.ownerId === mine);
  },
  async saveLedger(id, ledger: RecipeLedger) {
    const current = await this.book(id);
    if (current?.access !== "owner") throw Error("Only your own recipes can be edited");
    if (current.sample) {
      save(`sample-ledger.${id}`, { ...ledger, version: ledger.version + 1 });
      return (await this.book(id))!;
    }
    const books = own();
    const b = books.find((x) => x.id === id);
    if (!b) throw Error("Only your own drafts can be edited in the demo");
    const next = { ...b, ledger: { ...ledger, version: ledger.version + 1 }, health: undefined };
    save("books", books.map((x) => (x.id === id ? next : x)));
    return withAccess(next, this.current());
  },
  async saveDraft(book) {
    const u = this.current();
    const owner = u?.demoCookId || u?.id || "guest";
    const b: Book = {
      ...book,
      ownerId: owner,
      cookId: owner,
      sample: false,
    };
    save("books", [...own().filter((x) => x.id !== b.id), b]);
  },
  async deleteBook(id) {
    const book = await this.book(id);
    if (book?.access !== "owner" || book.sample) throw Error("Only your own drafts can be deleted");
    save("books", own().filter((b) => b.id !== id));
    save(`feedback.${id}`, null);
    save(`feedback-state.${id}`, null);
  },
  async publish(id, opts) {
    const books = own();
    const b = books.find((x) => x.id === id);
    if (!b) throw Error("Book not found");
    const next: Book = {
      ...b,
      visibility: opts.visibility,
      price: opts.price,
      listingId: b.listingId || "l-" + id,
      publishedAt: b.publishedAt || new Date().toISOString(),
      ledger: {
        ...b.ledger,
        status: "complete",
        dish: { ...b.ledger.dish, description: opts.description || b.ledger.dish.description },
      },
    };
    save("books", books.map((x) => (x.id === id ? next : x)));
    return withAccess(next, this.current());
  },
  async buy(id) {
    const u = this.current();
    if (!u) throw Error("Sign in to buy · खरीदने के लिए लॉग इन करें");
    const b = await this.book(id);
    if (!b) throw Error("Book not found");
    const existing = allPurchases().find((p) => p.buyerId === u.id && p.bookId === id);
    if (existing) return existing;
    const p: PurchaseRecord = {
      id: "p-" + uid().slice(0, 8),
      bookId: id,
      listingId: b.listingId,
      buyerId: u.id,
      cookId: b.cookId,
      title: b.ledger.dish.name,
      amount: b.price,
      at: new Date().toISOString(),
    };
    save("purchases", [...allPurchases(), p]);
    return p;
  },
  async purchases() {
    const u = this.current();
    return u ? allPurchases().filter((p) => p.buyerId === u.id) : [];
  },
  async earnings() {
    const u = this.current();
    const cookId = u?.demoCookId || u?.id;
    if (!cookId) return earningsFrom([], []);
    const books = everything(u).filter((b) => b.cookId === cookId);
    const live = allPurchases().filter((p) => p.cookId === cookId);
    const history = u?.demoCookId ? sampleHistory(u.demoCookId) : [];
    return earningsFrom([...history, ...live], books);
  },
  async cook(id) {
    const u = this.current();
    const c = cookById(id);
    const books = everything(u).filter((b) => b.cookId === id && b.visibility === "public");
    if (c) return { cook: c, books };
    const mine = books[0];
    if (!mine) return null;
    return {
      cook: {
        id,
        name: mine.cookName,
        place: mine.region,
        since: { en: "", hi: "" },
        story: mine.ledger.story || { en: "", hi: "" },
        quote: { en: "", hi: "" },
        joinedAt: mine.publishedAt || new Date().toISOString(),
      },
      books,
    };
  },
  async cooks() {
    return cooks;
  },
  async markCooked(id) {
    const marks = cookedMarks();
    marks[id] = (marks[id] || 0) + 1;
    save("cooked", marks);
    return (await this.book(id))?.cookedCount || marks[id];
  },
  async leaveFeedback(id, input) {
    const book = await this.book(id);
    if (!book?.unlocked || (book.visibility === "private" && book.access === "viewer")) throw Error("Recipe unavailable");
    const buyerId = this.current()?.id || "guest";
    const { entries } = demoFeedback(book);
    const item = prepareFeedback(book.ledger, input, uid());
    const repeat = feedbackRepeat(entries.filter((e) => e.buyerId === buyerId).map((e) => e.item), item);
    if (repeat) return repeat;
    save(`feedback.${id}`, [...entries, { buyerId, item }]);
    return item;
  },
  async feedbackDigest(id) {
    const book = await this.book(id);
    if (book?.access !== "owner") throw Error("Only the cook can see feedback");
    return demoFeedback(book).digest;
  },
  async respondToFeedback(id, themeId, input) {
    const book = await this.book(id);
    if (book?.access !== "owner") throw Error("Only the cook can answer");
    const { state, digest } = demoFeedback(book);
    const theme = digest.themes.find((t) => t.id === themeId);
    if (!theme) throw Error("Unknown question");
    if (theme.status !== "open") return digest;
    const { status, answer, quantity } = UpdateFeedbackThemeRequest.parse(input);
    const at = new Date().toISOString();
    if (status === "answered") {
      if (!answer?.trim()) throw Error("An answer is required");
      await this.saveLedger(id, applyCookAnswer(book.ledger, theme, answer, at, quantity));
    }
    state.decisions[themeId] = { status, at, answer };
    save(`feedback-state.${id}`, state);
    return this.feedbackDigest(id);
  },
  async nutrition(id) {
    const b = await this.book(id);
    return b?.unlocked ? localNutrition(b) : null;
  },
  async understanding(id) {
    const b = await this.book(id);
    return b?.unlocked ? localUnderstanding(b) : null;
  },
  async pdf() {
    return null;
  },
  // Demo mode has no service, so there is nothing remembered and nothing to measure with.
  async memory() {
    return [];
  },
  async forgetMemory() {},
  async calibrate() {
    return {
      ok: false as const,
      reason: "failed" as const,
      message: {
        en: "Measuring needs the Svaad service; demo mode has no camera model.",
        hi: "नापने के लिए Svaad सेवा चाहिए; डेमो मोड में यह नहीं है।",
      },
    };
  },
};
