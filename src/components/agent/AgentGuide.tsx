import React, { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { ButtonLink, IconButton, KitButton } from "../ui/kit";
import { cn } from "../ui/cn";
import { surface } from "../ui/surface";
import { useToast } from "../ui";
import { EXAMPLE_QUESTIONS, INSTALL_PATH, INSTALL_PROMPT, SKILL_ZIP_PATH } from "./agentLinks";

// The /ai page: how to let an AI coding agent (Claude Code, Codex, Gemini CLI, Cursor...) build and
// test flows with the site's own engine on the player's computer. A content page
// (docs/design-system/patterns.md "Content pages"): one readable column, no cards around prose. The
// one action is copying the install prompt; the agent does the rest from /agent/install.md.

/**
 * The prompt with its link kept whole: the link is an inline block, so on a wide screen it moves to
 * its own line instead of breaking; on a phone, where it is wider than the box, it breaks only
 * between its parts (after "https://" and after each later "/"), never inside "//".
 */
function promptText(prompt: string): React.ReactNode {
  const at = prompt.indexOf("https://");
  if (at < 0) return prompt;
  const url = prompt.slice(at);
  const parts = url.split(/(?<=\/\/)|(?<=[^/]\/)(?!\/)/);
  return (
    <>
      {prompt.slice(0, at)}
      <span className="inline-block">{parts.flatMap((part, i) => (i === 0 ? [part] : [<wbr key={i} />, part]))}</span>
    </>
  );
}

/** Copy text; true when it reached the clipboard. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** "Copied" for two seconds after a copy, then back. */
function useCopied(): [boolean, () => void] {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const mark = () => {
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 2000);
  };
  return [copied, mark];
}

const H2: React.FC<{ id: string; children: React.ReactNode }> = ({ id, children }) => (
  <h2 id={id} className="text-title text-fg">
    {children}
  </h2>
);

const Prose: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <p className={cn("max-w-prose text-body leading-relaxed text-fg-body", className)}>{children}</p>
);

/** The install prompt in a well, with its copy button. If the clipboard is refused, the text is selected for a manual copy. */
const PromptBox: React.FC = () => {
  const { toast } = useToast();
  const [copied, markCopied] = useCopied();
  const textRef = useRef<HTMLParagraphElement>(null);
  const copy = async () => {
    if (await copyText(INSTALL_PROMPT)) return markCopied();
    const el = textRef.current;
    const sel = window.getSelection();
    if (el && sel) {
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    toast({ title: "Couldn't copy", description: "The prompt is selected: copy it with Ctrl+C (Cmd+C on a Mac).", variant: "warning" });
  };
  return (
    <div className={cn(surface.well, "mt-3 flex flex-col gap-3 p-3 sm:flex-row sm:items-start")}>
      <p ref={textRef} className="min-w-0 flex-1 font-mono text-body leading-relaxed break-words text-fg select-all">
        {promptText(INSTALL_PROMPT)}
      </p>
      <KitButton variant="primary" size="md" onClick={copy} className="self-start" aria-describedby="agent-copy-status">
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copied ? "Copied" : "Copy prompt"}
      </KitButton>
      <span id="agent-copy-status" role="status" className="sr-only">
        {copied ? "Prompt copied" : ""}
      </span>
    </div>
  );
};

/** One example question with its own copy button. */
const Example: React.FC<{ text: string }> = ({ text }) => {
  const [copied, markCopied] = useCopied();
  return (
    <li className="flex min-w-0 items-center gap-2 py-2">
      <span className="min-w-0 flex-1 text-body text-fg-body">{text}</span>
      <IconButton aria-label={copied ? "Copied" : "Copy this question"} onClick={async () => (await copyText(text)) && markCopied()}>
        {copied ? <Check /> : <Copy />}
      </IconButton>
    </li>
  );
};

export const AgentGuide: React.FC = () => (
  <div className="mx-auto w-full max-w-3xl min-w-0 px-3 pt-8 pb-12 sm:px-4">
    <h1 className="text-hero text-fg">Build flows with an AI agent</h1>
    <Prose className="mt-2">
      A coding agent such as Claude Code, Codex, Gemini CLI or Cursor can design layouts, build flows and test them for
      you with this site's own simulator, running on your computer. Tell it what you have and what you want: it tries the
      options, compares them over days of game time and gives you a flows file to import here.
    </Prose>

    <section aria-labelledby="agent-setup" className="mt-8">
      <H2 id="agent-setup">Set it up</H2>
      <Prose className="mt-1">Paste this into your agent:</Prose>
      <PromptBox />
      <ol className="mt-3 max-w-prose list-decimal space-y-1 pl-5 text-body leading-relaxed text-fg-body marker:text-fg-meta">
        <li>The agent installs the skill and checks your computer. It asks before installing anything else, such as Node.js.</li>
        <li>Start a new session with the agent so it picks up the skill.</li>
        <li>Ask it anything about your greenhouse.</li>
      </ol>
    </section>

    <section aria-labelledby="agent-ask" className="mt-8">
      <H2 id="agent-ask">Things to ask</H2>
      <ul className="mt-2 divide-y divide-line border-y border-line">
        {EXAMPLE_QUESTIONS.map((q) => (
          <Example key={q} text={q} />
        ))}
      </ul>
    </section>

    <section aria-labelledby="agent-does" className="mt-8">
      <H2 id="agent-does">What it does</H2>
      <ul className="mt-2 max-w-prose list-disc space-y-1.5 pl-5 text-body leading-relaxed text-fg-body marker:text-fg-meta">
        <li>Runs the same simulator and leaderboard test as this site, so it can try many variations and compare them fairly.</li>
        <li>Designs layouts with the SkyShards solver on your computer. That needs Python; the agent sets it up the first time, with your permission.</li>
        <li>Imports your stats by username, and reads the layout rankings and Bazaar prices.</li>
        <li>Never logs in or submits a layout for you. Layouts its solver finds are added to the site's shared cache of solutions, with nothing about you.</li>
      </ul>
    </section>

    <section aria-labelledby="agent-needs" className="mt-8">
      <H2 id="agent-needs">What you need</H2>
      <ul className="mt-2 max-w-prose list-disc space-y-1.5 pl-5 text-body leading-relaxed text-fg-body marker:text-fg-meta">
        <li>An agent that can run commands on your computer: a coding agent, not a chat in the browser.</li>
        <li>Node.js 20 or newer. The agent offers to install it if it's missing.</li>
      </ul>
    </section>

    <section aria-labelledby="agent-manual" className="mt-8">
      <H2 id="agent-manual">Install it yourself</H2>
      <Prose className="mt-1">
        Download the skill and unzip it into your agent's skills folder: <code className="font-mono text-fg">~/.claude/skills</code> for Claude Code,{" "}
        <code className="font-mono text-fg">~/.agents/skills</code> for most other agents.
      </Prose>
      <div className="mt-3 flex flex-wrap gap-2">
        <ButtonLink href={SKILL_ZIP_PATH} download size="md">
          Download the skill (.zip)
        </ButtonLink>
        <ButtonLink href={INSTALL_PATH} newTab size="md" variant="ghost">
          Install steps for agents
        </ButtonLink>
      </div>
    </section>
  </div>
);
