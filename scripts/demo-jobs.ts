import type { RawJob } from "../src/lib/types";

/** Sample postings for trying the app offline. Fictional companies. */
export const DEMO_JOBS: RawJob[] = [
  {
    id: "demo:demo:1", company: "Fieldwise AI", ats: "greenhouse", title: "Senior Product Manager, Generative AI",
    location: "Remote - India", url: "https://example.com/jobs/1", postedAt: null,
    description: "Own the roadmap for an LLM assistant used by clinicians and field sales teams. Define evaluation metrics, run experiments, partner with ML engineers on retrieval and agent workflows. 6+ years of product management, 2+ years shipping ML or AI products. Experience in agriculture, chemicals or other regulated industries is a plus.",
  },
  {
    id: "demo:demo:2", company: "Brightlane", ats: "lever", title: "Product Manager Intern",
    location: "London", url: "https://example.com/jobs/2", postedAt: null,
    description: "Summer internship supporting the growth team.",
  },
  {
    id: "demo:demo:3", company: "Northwind Analytics", ats: "ashby", title: "Product Manager, Billing",
    location: "London", url: "https://example.com/jobs/3", postedAt: null,
    description: "Own invoicing and payments flows for our SaaS platform. No AI or ML scope. 3+ years of B2B product experience.",
  },
  {
    id: "demo:demo:4", company: "Cobalt Labs", ats: "greenhouse", title: "Principal Product Manager, AI Agents Platform",
    location: "Bengaluru", url: "https://example.com/jobs/4", postedAt: null,
    description: "Lead the agent platform: tool use, evaluation harnesses, guardrails and cost controls for enterprise customers. 8+ years PM, deep familiarity with LLM APIs, strong written communication, measurable business impact.",
  },
  {
    id: "demo:demo:5", company: "Harbor Logistics", ats: "lever", title: "Software Engineer",
    location: "Remote", url: "https://example.com/jobs/5", postedAt: null,
    description: "Backend engineer for routing services.",
  },
  {
    id: "demo:demo:6", company: "Lumen Health Asia", ats: "lever", title: "Senior Product Manager, Generative AI",
    location: "Singapore", url: "https://example.com/jobs/6", postedAt: null,
    description: "Based in our Singapore APAC hub. Own GenAI tools for clinical teams across Asia. 7+ years PM, 2+ in AI. We support Employment Pass applications and offer relocation assistance for the right candidate.",
  },
  {
    id: "demo:demo:7", company: "Northstar Data", ats: "greenhouse", title: "Product Manager, LLM Platform",
    location: "Remote", url: "https://example.com/jobs/7", postedAt: null,
    description: "Fully remote role. Candidates must be located in the United States and authorized to work in the US; we are unable to sponsor visas. Own our LLM evaluation platform.",
  },
  {
    id: "demo:demo:8", company: "Polder AI", ats: "ashby", title: "Senior Product Manager, AI Agents",
    location: "Amsterdam, Netherlands (hybrid)", url: "https://example.com/jobs/8", postedAt: null,
    description: "Hybrid, 3 days a week in our Amsterdam office. Lead our AI agent product. We are a recognised sponsor and support highly skilled migrant visas, plus a relocation package.",
  },
  {
    id: "demo:demo:9", company: "Driftwood Labs", ats: "lever", title: "Product Lead, Applied AI",
    location: "Remote - Anywhere", url: "https://example.com/jobs/9", postedAt: null,
    description: "Remote-first company hiring worldwide; we employ through an employer of record in your country. Overlap of 4 hours with CET required. Lead applied AI products for enterprise customers.",
  },
  {
    id: "demo:demo:10", company: "Southern Cross Health Tech", ats: "greenhouse", title: "Senior Product Manager, HealthTech AI",
    location: "Sydney, Australia", url: "https://example.com/jobs/10", postedAt: null,
    description: "On-site in Sydney. Applicants must have full Australian working rights; we do not offer visa sponsorship. Own AI decision tools for clinics.",
  },
];
