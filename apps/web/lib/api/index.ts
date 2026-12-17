import { seeds, type Recipe, type Pair } from "../recipes";
import type { RecipeLedger, Bilingual } from "@svaad/contracts";
export type { RecipeLedger };
export const apiUrl = process.env.NEXT_PUBLIC_SVAAD_API_URL?.replace(/\/$/, "");
export const wsUrl = process.env.NEXT_PUBLIC_SVAAD_WS_URL;
export type User = { id: string; name: string; token?: string };
export type Purchase = {
  book: string;
  buyer: string;
  seller: string;
  price: number;
  date: string;
};
export type Shelf = {
  earnings?: import("@svaad/contracts").Earnings | null;
  recipes: Recipe[];
  purchases: Purchase[];
};
export function read<T>(key: string, fallback: T): T {
  const raw = localStorage.getItem("svaad." + key);
  return raw ? (JSON.parse(raw) as T) : fallback;
}
export function write(key: string, value: unknown) {
  localStorage.setItem("svaad." + key, JSON.stringify(value));
}
export const currentUser = () => read<User | null>("user", null);
export async function request<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const token = currentUser()?.token;
  const res = await fetch(apiUrl + path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...init.headers,
    },
  });
  if (!res.ok) throw new Error("Request failed (" + res.status + ")");
  return res.status === 204 ? (undefined as T) : await res.json();
}
const pair = (b: Bilingual | null | undefined): Pair => [
  b?.en || b?.hi || "",
  b?.hi || b?.en || "",
];
const twice = (s: string | null): Pair => [s || "", s || ""];
export function fromLedger(l: RecipeLedger): Recipe {
  return {
    ledger: l,
    id: l.id,
    title: pair(l.dish.name),
    cook: twice(l.cook.name),
    owner: l.cook.userId || undefined,
    region: twice(l.dish.region),
    category: twice(l.dish.category),
    diet: twice(l.dish.diet),
    story: pair(l.story || l.dish.description),
    art: "",
    price: 0,
    visibility: "private",
    draft: l.status === "draft",
    ingredients: l.ingredients.map((i) => ({
      name: pair(i.name),
      amount: twice(
        i.quantity.text ||
          [i.quantity.amount, i.quantity.unit]
            .filter((v) => v !== null)
            .join(" "),
      ),
      source: i.quantity.provenance,
    })),
    steps: l.steps.map((s) => pair(s.action)),
    photos: l.steps.flatMap((s) =>
      s.photos.flatMap((p) => (p.url ? [p.url] : [])),
    ),
  };
}
type LocalAccount = {
  name: string;
  email: string;
  salt: string;
  verifier: string;
};
async function verifier(password: string, salt: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: enc.encode(salt),
      iterations: 120000,
      hash: "SHA-256",
    },
    key,
    256,
  );
  return Array.from(new Uint8Array(bits), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
export interface KitchenClient {
  authenticate(
    signup: boolean,
    email: string,
    password: string,
    name: string,
  ): Promise<User>;
  shelf(): Promise<Shelf>;
  save(r: Recipe): Promise<void>;
  buy(r: Recipe, u: User): Promise<void>;
}
const localShelf = (): Shelf => ({
  recipes: [...seeds, ...read<Recipe[]>("books", [])],
  purchases: read<Purchase[]>("sales", []),
});
export const mock: KitchenClient = {
  async authenticate(signup, email, password, name) {
    const id = email.trim().toLowerCase();
    const accounts = read<LocalAccount[]>("accounts", []);
    let a = accounts.find((x) => x.email === id);
    if (signup) {
      if (a) throw Error("Account already exists · खाता पहले से है");
      const salt = crypto.randomUUID();
      a = { email: id, name, salt, verifier: await verifier(password, salt) };
      write("accounts", [...accounts, a]);
    } else if (!a || a.verifier !== (await verifier(password, a.salt)))
      throw Error("Check email and password · ईमेल और पासवर्ड जाँचें");
    const user = { id, name: a.name };
    const books = read<Recipe[]>("books", []);
    if (books.some((b) => b.owner === "guest"))
      write(
        "books",
        books.map((b) =>
          b.owner === "guest" ? { ...b, owner: id, cook: [a.name, a.name] } : b,
        ),
      );
    write("user", user);
    return user;
  },
  async shelf() {
    return localShelf();
  },
  async save(r) {
    const books = read<Recipe[]>("books", []);
    write("books", [...books.filter((x) => x.id !== r.id), r]);
  },
  async buy(r, u) {
    const sales = localShelf().purchases;
    if (sales.some((x) => x.buyer === u.id && x.book === r.id)) return;
    write("sales", [
      ...sales,
      {
        book: r.id,
        buyer: u.id,
        seller: r.owner || r.cook[0],
        price: r.price,
        date: new Date().toISOString(),
      },
    ]);
  },
};

import type {
  Recipe as RemoteRecipe,
  Listing,
  Purchase as RemotePurchase,
  Earnings,
  RecipeSummary,
  BookResponse,
} from "@svaad/contracts";
const endpoint = (id: string) => "/v1/recipes/" + encodeURIComponent(id);
const fromRecord = (r: RemoteRecipe): Recipe => ({
  ...fromLedger(r.ledger),
  owner: r.ownerId,
  visibility: r.visibility,
  listingId: r.listingId || undefined,
});
export const fromListing = (l: Listing): Recipe => ({
  id: l.recipeId,
  listingId: l.listingId,
  title: pair(l.title),
  story: pair(l.description),
  cook: twice(l.cookName),
  owner: l.cookId,
  region: twice(l.region),
  category: twice(l.category),
  diet: twice(l.diet),
  cover: l.coverPhotoUrl || undefined,
  art: "",
  photos: [],
  price: l.price.amountInr,
  visibility: l.visibility,
  ingredients: [],
  steps: [],
});
async function items<T>(path: string): Promise<T[]> {
  const result: T[] = [];
  let cursor: string | null = null;
  do {
    const p: { items: T[]; nextCursor: string | null } = await request(
      path + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
    );
    result.push(...p.items);
    cursor = p.nextCursor;
  } while (cursor);
  return result;
}
const clientId = process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID;
const region = process.env.NEXT_PUBLIC_AWS_REGION || "ap-south-1";
async function cognito(action: string, body: object) {
  const r = await fetch("https://cognito-idp." + region + ".amazonaws.com/", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": "AWSCognitoIdentityProviderService." + action,
    },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.message || "Sign-in failed");
  return data;
}
export async function confirmEmail(email: string, code: string) {
  await cognito("ConfirmSignUp", {
    ClientId: clientId,
    Username: email,
    ConfirmationCode: code,
  });
}
const remote: KitchenClient = {
  async authenticate(signup, email, password, name) {
    let token: string;
    let id: string = email;
    if (clientId) {
      if (signup) {
        const result = await cognito("SignUp", {
          ClientId: clientId,
          Username: email,
          Password: password,
          UserAttributes: [
            { Name: "email", Value: email },
            { Name: "name", Value: name },
          ],
        });
        if (!result.UserConfirmed) throw Error("CONFIRM_EMAIL");
      }
      const result = await cognito("InitiateAuth", {
        ClientId: clientId,
        AuthFlow: "USER_PASSWORD_AUTH",
        AuthParameters: { USERNAME: email, PASSWORD: password },
      });
      token = result.AuthenticationResult?.IdToken;
      if (!token) throw Error("Additional sign-in challenge required");
      id = JSON.parse(
        atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
      ).sub;
    } else if (
      process.env.NODE_ENV === "development" &&
      process.env.NEXT_PUBLIC_SVAAD_DEV_AUTH === "true"
    ) {
      token = "dev:" + id;
    } else
      throw Error(
        "Cognito client configuration required · लॉगिन कॉन्फ़िगरेशन आवश्यक है",
      );
    const user = { id, name: name || email, token };
    write("user", user);
    try {
      const p = await request<{ displayName: string; userId: string }>(
        "/v1/me",
      );
      user.name = p.displayName || user.name;
      user.id = p.userId;
      write("user", user);
    } catch (e) {
      write("user", null);
      throw e;
    }
    return user;
  },
  async shelf() {
    const user = currentUser();
    const [list, own, purchases, earnings] = await Promise.all([
      items<Listing>("/v1/marketplace/listings"),
      user ? items<RecipeSummary>("/v1/recipes") : [],
      user ? items<RemotePurchase>("/v1/purchases") : [],
      user ? request<Earnings>("/v1/me/earnings") : null,
    ]);
    const map = new Map(list.map((l) => [l.recipeId, fromListing(l)]));
    const ids = new Set([
      ...own.map((r) => r.recipeId),
      ...purchases.map((r) => r.recipeId),
    ]);
    await Promise.all(
      [...ids].map(async (id) => {
        const r = fromRecord(await request<RemoteRecipe>(endpoint(id)));
        map.set(id, { ...r, price: map.get(id)?.price || 0 });
      }),
    );
    const sales = new Map(
      [...purchases, ...(earnings?.recentSales || [])].map((s) => [
        s.purchaseId,
        s,
      ]),
    );
    return {
      recipes: [...map.values()],
      purchases: [...sales.values()].map((s) => ({
        book: s.recipeId,
        buyer: s.buyerId,
        seller: s.cookId,
        price: s.amountInr,
        date: s.purchasedAt,
      })),
      earnings,
    };
  },
  async save(r) {
    if (r.ledger && r.draft === false && r.ledger.status !== "complete")
      await request(endpoint(r.id), {
        method: "PATCH",
        body: JSON.stringify({ ledger: { ...r.ledger, status: "complete" } }),
      });
    await request(endpoint(r.id) + "/publish", {
      method: "POST",
      body: JSON.stringify({
        visibility: r.visibility,
        price: { amountInr: r.price },
      }),
    });
  },
  async buy(r) {
    await request(
      "/v1/marketplace/listings/" +
        encodeURIComponent(r.listingId || "") +
        "/purchase",
      { method: "POST" },
    );
  },
};
export const api: KitchenClient = apiUrl ? remote : mock;
export async function fetchBook(id: string) {
  return fromRecord(await request<RemoteRecipe>(endpoint(id)));
}
export async function pdf(id: string) {
  if (!apiUrl) {
    window.print();
    return;
  }
  let result = await request<BookResponse>(endpoint(id) + "/book", {
    method: "POST",
    body: JSON.stringify({ language: "bilingual" }),
  });
  for (let i = 0; i < 30 && result.status === "pending"; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    result = await request(endpoint(id) + "/book");
  }
  if (!result.url)
    throw Error(result.error || "PDF still preparing · PDF तैयार हो रही है");
  window.location.assign(result.url);
}
