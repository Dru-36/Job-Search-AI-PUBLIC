import type { Feedback, Profile, RawJob } from "../src/lib/types";
import type { EngineId, ScoreOutput, ScoringEngine } from "../src/lib/engines/types";
import { EngineError } from "../src/lib/engines/types";
import type { JsonCall, JsonModel } from "../src/lib/engines/claude-code";

export const profile: Profile = {
  name: "Test Person",
  contact: { firstName: "Test", lastName: "Person", email: "t@example.com", phone: "+91 1", location: "Mumbai", linkedin: "https://linkedin.com/in/t" },
  headline: "AI Product Manager",
  summary: "Senior AI PM",
  roles: [
    { id: "r1", company: "MedCo", title: "AI Product Manager", start: "2023-04", end: null },
    { id: "r2", company: "OldCo", title: "Product Manager", start: "2020-01", end: "2023-03" },
  ],
  achievements: [
    { id: "a1", roleId: "r1", text: "Launched a GenAI assistant for 400 field clinicians", metric: "cut report time 35%" },
    { id: "a2", roleId: "r1", text: "Built an LLM evaluation harness" },
    { id: "a3", roleId: "r2", text: "Shipped a pricing tool used by 12 sales teams" },
  ],
  skills: ["LLM evaluation", "Product strategy", "Experimentation"],
  education: [{ school: "IIT", degree: "B.Tech", year: "2015" }],
  standardAnswers: { notice_period: "60 days", work_authorization: "Authorized to work in India" },
  includeTitleKeywords: ["product manager"],
  excludeTitleKeywords: ["intern"],
  locations: ["london"],
  remoteOk: true,
  mustHaves: [],
  dealbreakers: [],
  tracks: [
    { id: "platform", name: "AI platform PM", titleKeywords: ["platform", "agents", "llm"], headline: "AI platform PM",
      summary: "Builds LLM platforms and evaluation", leadAchievementIds: ["a2"], skills: ["LLM evaluation", "Experimentation"] },
    { id: "healthtech", name: "HealthTech PM", titleKeywords: ["medical", "healthtech", "clinic", "patient"], headline: "HealthTech PM",
      summary: "GenAI for field teams", leadAchievementIds: ["a1"], skills: [] },
  ],
};

export function job(id: string, over: Partial<RawJob> = {}): RawJob {
  return {
    id,
    company: "Acme",
    ats: "greenhouse",
    title: "Senior Product Manager, AI",
    location: "London",
    url: `https://example.com/${id}`,
    description: "Own the GenAI roadmap. LLM evaluation, experimentation and stakeholder management. LLM LLM.",
    postedAt: null,
    ...over,
  };
}

/** Engine double: returns scores from a map, or throws when told to. */
export class FakeEngine implements ScoringEngine {
  calls: string[] = [];
  feedbackSeen: (Feedback | undefined)[] = [];
  constructor(
    public id: EngineId,
    private scores: Record<string, number> | ((jobId: string) => number),
    private failWith: "unavailable" | "bad_output" | null = null,
    public model = `${id}-model`,
    public label = id,
  ) {}
  async health() {
    return { ok: this.failWith === null, detail: "fake" };
  }
  async score(j: RawJob, _p: Profile, feedback?: Feedback): Promise<ScoreOutput> {
    this.calls.push(j.id);
    this.feedbackSeen.push(feedback);
    if (this.failWith) throw new EngineError(this.id, "fake failure", this.failWith);
    const s = typeof this.scores === "function" ? this.scores(j.id) : (this.scores[j.id] ?? 3);
    return { score: s, reasons: [`${this.id} says ${s}`], redFlags: [] };
  }
}

/** Claude double for tailoring and claim checks: answers by which schema it's asked for. */
export class FakeJsonModel implements JsonModel {
  calls: JsonCall[] = [];
  constructor(
    public tailorReply: unknown = goodTailor,
    public checkReply: (call: JsonCall) => unknown = () => ({ results: [] }),
  ) {}
  async runJson(call: JsonCall): Promise<unknown> {
    this.calls.push(call);
    const schema = call.schema as { required?: string[] };
    if (schema.required?.includes("coverNote")) return this.tailorReply;
    // The checker must answer for every claim; anything a test doesn't mention counts as supported.
    const reply = this.checkReply(call) as { results?: { id: string }[] };
    if (!Array.isArray(reply?.results)) return reply;
    const ids = [...call.prompt.matchAll(/^### (\S+)$/gm)].map((m) => m[1]).filter((id) => !reply.results!.some((r) => r.id === id));
    return { results: [...reply.results, ...ids.map((id) => ({ id, supported: true, issue: "" }))] };
  }
}

export const goodTailor = {
  headline: "AI Product Manager for GenAI products",
  summary: "Product manager shipping GenAI tools for field teams.",
  roles: [
    { roleId: "r1", bullets: [
      { text: "Launched a GenAI assistant for 400 field clinicians, cutting report time 35%", achievementIds: ["a1"] },
      { text: "Built an LLM evaluation harness", achievementIds: ["a2"] },
    ] },
    { roleId: "r2", bullets: [{ text: "Shipped a pricing tool used by 12 sales teams", achievementIds: ["a3"] }] },
  ],
  skills: ["LLM evaluation", "Experimentation"],
  coverNote: "I launched a GenAI assistant for field clinicians and want to bring that to Acme.",
  answers: [{ question: "What is your notice period?", answer: "60 days", sourceIds: ["standard:notice_period"] }],
};
