import type { CalibrateResponse, CookFact, MeasureUnit, Nutrition, RecipeLedger, Understanding, Visibility } from "@svaad/contracts";
import type { CreateFeedbackRequest, Feedback, FeedbackDigest, UpdateFeedbackThemeRequest } from "@svaad/contracts";
import type {
  Bi,
  Book,
  CookPage,
  EarningsView,
  Lang,
  PurchaseRecord,
  Role,
  User,
} from "../model";

export type AuthMode = "demo" | "cognito" | "local" | "dev";

export interface SignUpInput {
  email: string;
  password: string;
  name: string;
  lang: Lang;
  role: Role;
  elderName?: string;
}

export interface ListingFilter {
  q?: string;
  region?: string;
  category?: string;
  diet?: string;
  /** Only recipes that have earned this health tag (high_protein, light, low_salt, high_fibre). */
  health?: string;
  free?: boolean;
  sort?: "new" | "popular" | "price_asc" | "price_desc";
}

/**
 * One interface for the demo adapter (browser storage, scripted sessions) and
 * the realtime service. Screens only talk to this.
 */
export interface KitchenClient {
  kind: "demo" | "service";
  authMode(): Promise<AuthMode>;
  current(): User | null;
  signUp(input: SignUpInput): Promise<User>;
  signIn(email: string, password: string): Promise<User>;
  /** Demo only: sign in as one of the fictional sample cooks. */
  signInAsCook(cookId: string): Promise<User>;
  signOut(): void;
  updateProfile(patch: Partial<User>): Promise<User>;
  /** Code from the verification email (Cognito only). */
  confirmEmail?(email: string, code: string): Promise<void>;
  resendConfirmation?(email: string): Promise<void>;
  forgotPassword?(email: string): Promise<void>;
  resetPassword?(email: string, code: string, password: string): Promise<void>;

  listings(filter?: ListingFilter): Promise<Book[]>;
  book(id: string): Promise<Book | null>;
  myBooks(): Promise<Book[]>;
  saveLedger(id: string, ledger: RecipeLedger): Promise<Book>;
  /** Store a book created in a demo capture session. */
  saveDraft(book: Book): Promise<void>;
  deleteBook(id: string): Promise<void>;
  publish(
    id: string,
    opts: { visibility: Visibility; price: number; description?: Bi },
  ): Promise<Book>;
  buy(id: string): Promise<PurchaseRecord>;
  purchases(): Promise<PurchaseRecord[]>;
  earnings(): Promise<EarningsView>;
  cook(id: string): Promise<{ cook: CookPage; books: Book[] } | null>;
  cooks(): Promise<CookPage[]>;
  markCooked(id: string): Promise<number>;
  leaveFeedback(id: string, input: CreateFeedbackRequest): Promise<Feedback>;
  feedbackDigest(id: string): Promise<FeedbackDigest>;
  respondToFeedback(id: string, themeId: string, input: UpdateFeedbackThemeRequest): Promise<FeedbackDigest>;
  /** Estimated nutrition (Indian Food Composition Tables), or null when it cannot be computed here. */
  nutrition(id: string): Promise<Nutrition | null>;
  /** How Svaad built the recipe, session by session (owner only), or null when not available. */
  understanding(id: string): Promise<Understanding | null>;
  /** A URL for the PDF, or null when the browser should print the page. */
  pdf(id: string, onProgress?: (status: string) => void): Promise<string | null>;

  /** What Svaad remembers about the signed-in cook (empty in demo mode, which has no service). */
  memory(): Promise<CookFact[]>;
  /** Forget one remembered fact. */
  forgetMemory(id: string): Promise<void>;
  /** Measure her katori / chammach / glass from one camera frame (JPEG base64) and remember it. */
  calibrate(unit: MeasureUnit, jpeg: string): Promise<CalibrateResponse>;
}
