import type { FlatDraft, FlatForm, FormProblem, Room } from "./form";
import type { PriceBreakdown, PriceSource } from "./pricing";
import type { PriceCheck } from "./price-check";
import type { BuyerProfile, MatchScore } from "./score";
import type { Affordability } from "./emi";
import type { Comparison } from "./compare";
import type { SearchFilters } from "./ask";

/**
 * The contract between the website, the API and the AWS stack.
 * `fn` is the Lambda that serves the route. The stack creates one API Gateway route per entry.
 * auth: "public" = no login, "user" = any signed-in person, otherwise that role only.
 */
export type Role = "buyer" | "builder" | "admin";
export type RouteAuth = "public" | "user" | Role;
export type FunctionName = "auth" | "listings" | "search" | "deals" | "visits" | "reservations" | "admin" | "assistant";
export interface RouteDef { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string; auth: RouteAuth; fn: FunctionName }
const r = (fn: FunctionName, auth: RouteAuth, method: RouteDef["method"], path: string): RouteDef => ({ fn, auth, method, path });

export const ROUTES = {
  // auth (outside the VPC)
  authStart: r("auth", "public", "POST", "/auth/start"), //            {email, role} -> {session}
  authVerify: r("auth", "public", "POST", "/auth/verify"), //          {email, code, session, role} -> AuthResult
  // listings
  me: r("listings", "user", "GET", "/me"), //                          -> Me
  listFlats: r("listings", "public", "GET", "/flats"), //              ?bhk=2,3&maxPrice=&localities=a,b&amenities=&readyOnly=1&sort=price|newest -> {flats: FlatCard[]}
  getFlat: r("listings", "public", "GET", "/flats/{id}"), //           -> FlatDetail
  compare: r("listings", "public", "GET", "/compare"), //              ?a=&b= -> CompareResult
  builderProfileGet: r("listings", "builder", "GET", "/builder/profile"), //  -> {profile: BuilderProfile | null}
  builderProfilePut: r("listings", "builder", "PUT", "/builder/profile"), //  {companyName, reraPromoterNo} -> {profile}
  builderProjects: r("listings", "builder", "GET", "/builder/projects"), //   -> {projects: ProjectView[]}
  builderProjectCreate: r("listings", "builder", "POST", "/builder/projects"), // ProjectInput -> {project: ProjectView}
  builderFlats: r("listings", "builder", "GET", "/builder/flats"), //         -> {flats: BuilderFlat[]}
  builderFlatGet: r("listings", "builder", "GET", "/builder/flats/{id}"), //  -> BuilderFlat
  builderFlatCreate: r("listings", "builder", "POST", "/builder/flats"), //   {projectId, form: FlatDraft} -> BuilderFlat
  builderFlatSave: r("listings", "builder", "PUT", "/builder/flats/{id}"), // {form: FlatDraft} -> BuilderFlat
  builderFlatSubmit: r("listings", "builder", "POST", "/builder/flats/{id}/submit"), // -> BuilderFlat, or 422 form_incomplete with {problems}
  builderFlatCopy: r("listings", "builder", "POST", "/builder/flats/{id}/copy"), //     {unitLabels: string[]} -> {flats: BuilderFlat[]}
  builderFlatOffer: r("listings", "builder", "PUT", "/builder/flats/{id}/offer"), //    {price, endsAt} or {price: null} -> BuilderFlat
  builderPhotoUpload: r("listings", "builder", "POST", "/builder/flats/{id}/photos"), // {kind, contentType, sizeBytes} -> {photo: Photo, upload: UploadForm}
  builderPhotoDelete: r("listings", "builder", "DELETE", "/builder/flats/{id}/photos/{photoId}"), // -> {ok}
  // search + match
  profileGet: r("search", "buyer", "GET", "/me/profile"), //           -> {profile: BuyerProfile | null, affordability: Affordability | null}
  profilePut: r("search", "buyer", "PUT", "/me/profile"), //           BuyerProfile -> same as GET
  matches: r("search", "buyer", "GET", "/me/matches"), //              -> MatchesResult, or 409 profile_missing
  myFlat: r("search", "buyer", "GET", "/me/flats/{id}"), //            -> MyFlat
  saved: r("search", "buyer", "GET", "/me/saved"), //                  -> {flats: FlatCard[]}
  save: r("search", "buyer", "PUT", "/me/saved/{flatId}"), //          -> {ok}
  unsave: r("search", "buyer", "DELETE", "/me/saved/{flatId}"), //     -> {ok}
  // group deals
  projectDeal: r("deals", "public", "GET", "/projects/{id}/deal"), //  -> {deal: DealView | null}
  builderDealOpen: r("deals", "builder", "POST", "/builder/projects/{id}/deal"), // {discountPct, minBuyers, days} -> {deal}
  myDeals: r("deals", "buyer", "GET", "/me/deals"), //                 -> {deals: DealView[]}
  dealJoin: r("deals", "buyer", "POST", "/deals/{id}/join"), //        -> {deal}
  dealLeave: r("deals", "buyer", "DELETE", "/deals/{id}/join"), //     -> {deal}
  // site visits
  visits: r("visits", "user", "GET", "/visits"), //                    -> {visits: VisitView[]} own visits (buyer) or leads (builder)
  visitBook: r("visits", "buyer", "POST", "/visits"), //               {flatId, slotAt} -> {visit}
  visitUpdate: r("visits", "user", "PATCH", "/visits/{id}"), //        {status: confirmed|done|cancelled} -> {visit}
  // reservations, handover, reviews
  reservations: r("reservations", "user", "GET", "/reservations"), //  -> {reservations: ReservationView[]}
  reserve: r("reservations", "buyer", "POST", "/reservations"), //     {flatId} -> {reservation}
  reservationUpdate: r("reservations", "user", "PATCH", "/reservations/{id}"), // {action: cancel|confirm|handover} -> {reservation}
  handoverCheck: r("reservations", "buyer", "POST", "/reservations/{id}/handover-check"), // {broken: {itemKey, received, note}[]} -> {reservation}
  issueReply: r("reservations", "builder", "POST", "/issues/{id}/reply"), // {accept: boolean, reply} -> {reservation}
  review: r("reservations", "buyer", "POST", "/reservations/{id}/review"), // {stars, comment} -> {reservation}
  // admin
  adminQueue: r("admin", "admin", "GET", "/admin/queue"), //           -> AdminQueue
  adminBuilderDecide: r("admin", "admin", "POST", "/admin/builders/{id}/decide"), // {approve, note} -> {ok}
  adminFlatDecide: r("admin", "admin", "POST", "/admin/flats/{id}/decide"), //       {version, approve, note} -> {ok}
  adminFlats: r("admin", "admin", "GET", "/admin/flats"), //           -> {flats: AdminFlat[]}
  adminFlatVisibility: r("admin", "admin", "POST", "/admin/flats/{id}/visibility"), // {hidden, note} -> {ok}
  adminIssueDecide: r("admin", "admin", "POST", "/admin/issues/{id}/decide"), //     {uphold, note} -> {ok}
  adminReport: r("admin", "admin", "GET", "/admin/report"), //         -> DemandReport
  adminAudit: r("admin", "admin", "GET", "/admin/audit"), //           -> {entries: AuditEntry[]}
  // AI helper (outside the VPC)
  ask: r("assistant", "public", "POST", "/assistant"), //              {question} -> AskResult
} as const satisfies Record<string, RouteDef>;
export type RouteName = keyof typeof ROUTES;

/** Every failed request has this body. `code` is stable, `message` can be shown to people. */
export interface ApiError { error: { code: string; message: string; problems?: FormProblem[] } }

export interface Me { id: string; email: string; role: Role }
export interface AuthResult { token: string; expiresAt: string; me: Me }

export type FlatStatus = "draft" | "live" | "hidden" | "reserved" | "handed_over";
export type VersionStatus = "draft" | "pending" | "approved" | "rejected" | "superseded";
export type PhotoKind = "photo" | "floor_plan" | "brochure";
export interface Photo { id: string; kind: PhotoKind; url: string; approved: boolean }
/** Browser sends a multipart POST: every field first, then the file as "file". */
export interface UploadForm { url: string; fields: Record<string, string> }

export type DealStatus = "open" | "unlocked" | "expired";
export interface DealView {
  id: string; projectId: string; projectName: string; status: DealStatus; minBuyers: number; members: number; discountPct: number;
  closesAt: string; /** Set when unlocked: members must reserve before this. */ priceValidUntil: string | null; flatsLeft: number; joined: boolean;
}

export interface FlatCard {
  id: string; status: FlatStatus; projectId: string; projectName: string; builderName: string; trust: number;
  locality: string; lat: number; lng: number; unitLabel: string; bhk: number; carpetSqft: number; floor: number; totalFloors: number;
  facing: string; possession: FlatForm["possession"]; rooms: Room[]; amenities: FlatForm["amenities"]; photoUrl: string | null;
  listTotal: number; /** Best price open to everyone. */ total: number; priceSource: PriceSource; allIn: number; offerEndsAt: string | null;
  deal: DealView | null;
}
export interface ReviewView { stars: number; comment: string; createdAt: string; projectName: string }
export interface FlatDetail extends FlatCard {
  form: FlatForm; breakdown: PriceBreakdown; photos: Photo[]; address: string; description: string; reraNo: string;
  builder: { id: string; name: string; trust: number; reraPromoterNo: string; reviews: ReviewView[]; brokenPromises: number };
  priceHistory: { version: number; listTotal: number; approvedAt: string }[];
}
export interface CompareResult { a: FlatDetail; b: FlatDetail; comparison: Comparison }

export interface MyPrice { total: number; source: PriceSource; breakdown: PriceBreakdown; emi: number | null }
export interface MatchItem { flat: FlatCard; myPrice: MyPrice; result: MatchScore }
export interface MatchesResult { matches: MatchItem[]; skipped: { bhk: number; budget: number }; budget: { amount: number; limitedBy: "budget" | "loan" } }
/** What this buyer can do with this flat right now. `blocked` explains a disabled reserve button. */
export interface MyFlat { price: MyPrice; score: MatchScore | null; saved: boolean; visit: VisitView | null; reservation: ReservationView | null; canReserve: boolean; blocked: string | null }
export interface ProfileResult { profile: BuyerProfile | null; affordability: Affordability | null }

export type ReviewState = "pending" | "verified" | "rejected";
export interface BuilderProfile { id: string; companyName: string; reraPromoterNo: string; status: ReviewState; reviewNote: string | null; trust: number }
export interface ProjectInput { name: string; locality: string; address: string; lat: number; lng: number; reraNo: string; description: string }
export interface ProjectView extends ProjectInput { id: string; liveFlats: number; totalFlats: number; deal: DealView | null }
export interface PriceWarning { check: PriceCheck; message: string }
export interface BuilderFlat {
  id: string; projectId: string; projectName: string; unitLabel: string; status: FlatStatus; liveVersion: number | null; liveTotal: number | null;
  /** The newest version: what the builder edits next. */
  version: { version: number; status: VersionStatus; form: FlatDraft; listTotal: number | null; reviewNote: string | null; warnings: PriceWarning[] };
  problems: FormProblem[]; photos: Photo[]; offer: { price: number; endsAt: string } | null; saves: number;
}

export type VisitStatus = "requested" | "confirmed" | "done" | "cancelled";
export interface FlatRef { id: string; unitLabel: string; projectName: string; locality: string; bhk: number }
export interface VisitView { id: string; flat: FlatRef; slotAt: string; status: VisitStatus; /** Buyer email for the builder, company name for the buyer. */ contact: string }

export type ReservationStatus = "held" | "confirmed" | "handed_over" | "cancelled" | "expired";
export type IssueStatus = "open" | "accepted" | "disputed" | "upheld" | "dismissed";
export interface IssueView { id: string; itemKey: string; label: string; promised: string; received: string; note: string; status: IssueStatus; builderReply: string | null; decisionNote: string | null }
export interface ReservationView {
  id: string; flat: FlatRef; status: ReservationStatus; price: number; priceSource: PriceSource; allIn: number; heldUntil: string | null; createdAt: string; contact: string;
  /** The approved form exactly as it was on the day of reservation. The handover is checked against this. */
  promised: { itemKey: string; label: string; value: string }[];
  checkedAt: string | null; issues: IssueView[]; review: { stars: number; comment: string } | null;
}

export interface AdminQueue {
  builders: BuilderProfile[];
  flats: { flatId: string; version: number; submittedAt: string; unitLabel: string; projectName: string; locality: string; builderName: string; reraNo: string; form: FlatForm; breakdown: PriceBreakdown; previousTotal: number | null; /** Labels of answers that changed since the live version. */ changes: string[]; warnings: PriceWarning[]; photos: Photo[] }[];
  issues: (IssueView & { projectName: string; unitLabel: string; builderName: string })[];
}
export interface AdminFlat { id: string; unitLabel: string; projectName: string; builderName: string; status: FlatStatus; listTotal: number | null }
export interface DemandReport {
  buyers: number; liveFlats: number;
  byLocality: { locality: string; buyersWant: number; liveFlats: number; views: number }[];
  byBhk: { bhk: number; buyersWant: number; liveFlats: number }[];
  byBudget: { label: string; buyersWant: number; liveFlats: number }[];
}
export interface AuditEntry { id: string; at: string; actor: string; action: string; entity: string; entityId: string; detail: Record<string, unknown> }
export interface AskResult { answer: string; filters: SearchFilters; flats: FlatCard[]; usedAi: boolean }
