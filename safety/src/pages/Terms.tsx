import React from 'react';
import { motion } from 'motion/react';
import { Shield, FileText, ExternalLink } from 'lucide-react';

export default function Terms() {
  return (
    <div className="max-w-4xl mx-auto space-y-12 py-12">
      <div className="space-y-4 text-center">
        <div className="inline-block border border-[#141414] px-4 py-1 font-mono text-[10px] uppercase tracking-[0.3em] mb-4">
          Legal Document: CST-TOS-002
        </div>
        <h1 className="text-6xl font-bold uppercase tracking-tighter">Terms of Service</h1>
        <p className="opacity-70 font-mono text-xs uppercase tracking-widest">BeSafe Network Service Terms • Last Updated: December 22, 2026</p>
      </div>

      <div className="border-2 border-[#141414] p-6 md:p-8 bg-indigo-50/50 space-y-3">
        <p className="font-mono text-xs uppercase tracking-widest font-bold flex items-center gap-2">
          <FileText className="w-4 h-4" /> Canonical Legal Documents
        </p>
        <p className="text-sm opacity-80 leading-relaxed">
          This page mirrors the published BeSafe Network Service Terms. The canonical versions of all CStudios legal
          documents — including the CStudios Master Terms of Service, which these Service Terms supplement and which
          governs your use of BeSafe Network — are maintained at:
        </p>
        <ul className="font-mono text-xs space-y-2">
          <li>
            <a href="https://legal.chillboiostudios.com/terms/besafe-network/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline hover:opacity-70">
              BeSafe Network Service Terms <ExternalLink className="w-3 h-3" />
            </a>
          </li>
          <li>
            <a href="https://legal.chillboiostudios.com/terms/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline hover:opacity-70">
              CStudios Master Terms of Service <ExternalLink className="w-3 h-3" />
            </a>
          </li>
          <li>
            <a href="https://legal.chillboiostudios.com/guidelines/besafe-network/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline hover:opacity-70">
              BeSafe Network Community &amp; Content Guidelines <ExternalLink className="w-3 h-3" />
            </a>
          </li>
        </ul>
      </div>

      <div className="border-2 border-[#141414] p-8 md:p-12 space-y-12 bg-white/50">
        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">01</span>
            Relationship to the Master Terms
          </h2>
          <p className="opacity-80 leading-relaxed">
            These BeSafe Network Service Terms supplement the CStudios Master Terms of Service. They apply to the BeSafe website, dashboard, core Discord bot, custom Discord bot client hosting, VRChat scanner and group integrations, global and custom banlists, reputation systems, age-verification terminal, emergency controls, reporting and appeal systems, Developer API, and related services.
          </p>
          <p className="opacity-80 leading-relaxed">
            Privacy practices are described in the BeSafe Network Privacy Notice. Conduct rules are described in the BeSafe Network Community and Content Guidelines.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">02</span>
            Nature of the Service
          </h2>
          <p className="opacity-80 leading-relaxed">
            BeSafe Network is a trust-and-safety system that provides cross-platform moderation intelligence, enforcement automation, reputation indicators, verification workflows, reports, evidence management, and safety alerts. BeSafe does not replace independent judgment by server owners, group owners, community moderators, or platform operators. Safety signals may be incomplete, outdated, or incorrect.
          </p>
          <p className="opacity-80 leading-relaxed">
            BeSafe Network may be offered through the web, Google Play, the Apple App Store, Windows desktop or development applications, and related administrative interfaces. Distribution-platform rules, age ratings, privacy requirements, reporting requirements, payment rules, and account-deletion requirements apply to the relevant copy of the Service. For an Apple-distributed copy, Apple's standard Licensed Application End User License Agreement governs the license to the application software; these Service Terms continue to govern use of the BeSafe service, accounts, dashboards, APIs, bots, integrations, and backend features.
          </p>
          <p className="opacity-80 leading-relaxed">
            Local community operators retain sole responsibility for deciding how to configure and use BeSafe signals, whether to ban or unban a person, and how to comply with the rules of Discord, VRChat, websites, DawnChat, and other connected platforms.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">03</span>
            Authority &amp; Integration Eligibility
          </h2>
          <p className="opacity-80 leading-relaxed">
            You may connect a Discord server, VRChat group, website, bot, API client, or other integration only if you are the owner or have authorization from the owner. You must accurately represent your authority and must not connect communities, accounts, groups, or credentials you do not control or lack permission to use.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">04</span>
            Custom Discord Bot Tokens &amp; Client Isolation
          </h2>
          <p className="opacity-80 leading-relaxed">
            Guild operators may provide a custom Discord bot token to operate a custom-branded moderation or utility client:
          </p>
          <ul className="list-disc pl-6 space-y-2 opacity-80 text-sm">
            <li><strong>Credential responsibility:</strong> You represent that the token belongs to you or your server team and that you are authorized to use it. Tokens must be rotated immediately if compromised.</li>
            <li><strong>Permitted use:</strong> Tokens are used solely to operate the configured Discord gateway connection, slash commands, moderation tasks, presence, and related features.</li>
            <li><strong>Privileged intents &amp; permissions:</strong> You are responsible for enabling required Discord Developer Portal intents and granting appropriate server permissions.</li>
            <li><strong>Presence &amp; branding:</strong> Custom statuses, activities, names, avatars, and command behavior must comply with Discord terms and must not be vulgar, deceptive, infringing, offensive, or misleading.</li>
            <li><strong>Isolation:</strong> Custom bot configurations are logically isolated by the Service, but no system is perfectly secure. You must use least-privilege permissions and must not place unrelated secrets in bot configuration fields.</li>
          </ul>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">05</span>
            Global &amp; Custom Banlists
          </h2>
          <p className="opacity-80 leading-relaxed">
            Server administrators may create, link, or manage custom banlists containing Discord identifiers and VRChat user identifiers:
          </p>
          <ul className="list-disc pl-6 space-y-2 opacity-80 text-sm">
            <li><strong>Good-faith list management:</strong> Banlist entries must be based on genuine safety, security, fraud, exploitation, harassment, or community-protection concerns. Lists must not be used for personal harassment, discrimination, competitive exclusion, retaliation, brigading, or suppression of criticism.</li>
            <li><strong>Evidence &amp; accuracy:</strong> List creators should maintain accurate reasons and supporting evidence. False, misleading, or bad-faith entries may be removed and may result in enforcement.</li>
            <li><strong>Enforcement modes:</strong> Connected servers may choose modes such as global-only, custom-only, or combined enforcement where offered. The linking administrator is responsible for the selected mode and resulting local actions.</li>
            <li><strong>No ownership of people:</strong> A banlist entry is a moderation signal, not a determination of guilt, civil liability, or criminal conduct.</li>
          </ul>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">06</span>
            Automated Unban Pipelines &amp; Appeals
          </h2>
          <p className="opacity-80 leading-relaxed">
            Where automatic unban options are enabled, revocation, purge, or successful appeal of an eligible ban may trigger removal of that ban across participating Discord servers or VRChat groups. Automation may fail, be delayed, or be unavailable because of third-party platform limits, permissions, outages, or configuration errors.
          </p>
          <p className="opacity-80 leading-relaxed">
            Local operators may re-ban a person under lawful local rules, but must not use local re-bans to evade network decisions in bad faith or to continue harassment. Appeal decisions may be limited, delayed, or declined for severe abuse, exploitation, fraud, evasion, or legal risk.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">07</span>
            VRChat Integrations &amp; Group Automation
          </h2>
          <p className="opacity-80 leading-relaxed">
            If you connect a VRChat group or account integration:
          </p>
          <ul className="list-disc pl-6 space-y-2 opacity-80 text-sm">
            <li><strong>Banning &amp; alerts:</strong> If automatic banning is disabled or unavailable, the system may send staff warnings to configured channels instead of performing group bans.</li>
            <li><strong>Credentials &amp; 2FA:</strong> Credentials or TOTP keys used to maintain scanning or enforcement must be provided only by authorized operators and must be protected. Features may be rate-limited or suspended to comply with VRChat availability and rules.</li>
            <li><strong>Account linking:</strong> Users may link accounts through friend-request verification, profile biography codes, or similar methods. You may only link accounts you own or control and must not manipulate verification codes or impersonate others.</li>
            <li><strong>Mutuals background checks:</strong> Where enabled, friend-list or mutual-group information may be scanned for blacklist or safety matches. Matches are alerts for human review and do not by themselves justify automatic banning unless a separate feature is explicitly configured and lawful.</li>
            <li><strong>Emergency instance control:</strong> Authorized moderators may be able to list or close active group instances during raids or security incidents. This power must be used only for legitimate safety reasons and not to grief, harass, or disrupt legitimate communities.</li>
          </ul>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">08</span>
            Reputation, Warnings &amp; Trust Classifications
          </h2>
          <p className="opacity-80 leading-relaxed">
            Reputation scores, warning counts, Trust Index classifications, and similar signals are informational moderation tools. They are not factual findings, background checks for employment or housing, credit scores, criminal records, or professional certifications. You may not use them for unlawful discrimination, harassment, public shaming, or decisions outside legitimate community-safety purposes.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">09</span>
            Clinical Watchlist &amp; Evidence Dossiers
          </h2>
          <p className="opacity-80 leading-relaxed">
            The Clinical Watchlist is a safety-monitoring label, not a medical or psychological diagnosis. Entries, investigator notes, screenshots, links, proof files, severity labels, and evidence dossiers are maintained for threat detection, audit verification, appeal review, and prevention of repeat abuse.
          </p>
          <p className="opacity-80 leading-relaxed">
            You may not access, distribute, alter, or misuse restricted evidence or investigator information. Submitting false evidence or attempting to manipulate investigators is a severe violation.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">10</span>
            Developer API
          </h2>
          <p className="opacity-80 leading-relaxed">
            Developers must comply with documented scopes, rate limits, authentication rules, and security requirements:
          </p>
          <ul className="list-disc pl-6 space-y-2 opacity-80 text-sm">
            <li>API keys are sensitive credentials and must be stored securely server-side.</li>
            <li>API data may not be used to create a competing database, mirror, or safety service without written permission.</li>
            <li>Excessive scraping, abusive request patterns, credential sharing, unauthorized redistribution, or attempts to stress the network may result in key revocation.</li>
            <li>False data submitted through write or contribution endpoints may result in termination of the associated developer account, API keys, bots, and linked integrations.</li>
            <li>Developers must provide required privacy disclosures and must not use API data for unlawful surveillance, discrimination, harassment, or automated decisions unrelated to legitimate community safety.</li>
          </ul>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">11</span>
            Manual Age Verification &amp; Anti-Fraud Rules
          </h2>
          <p className="opacity-80 leading-relaxed">
            The BeSafe age-verification terminal is a manual review system intended to establish age status while minimizing retention of sensitive materials:
          </p>
          <ul className="list-disc pl-6 space-y-2 opacity-80 text-sm">
            <li><strong>Eligible users may verify:</strong> Users must satisfy the minimum-age rules in the Master Terms. Users under 18 must have parent or legal-guardian permission before submitting verification materials. Verified users under 18 may retain verified status but must not receive adult-only access or be represented as adults. Users whose verified date of birth establishes that they are 18 or older may receive adult verification where enabled.</li>
            <li><strong>VRChat synchronization:</strong> Where supported, age status may synchronize with linked VRChat account signals.</li>
            <li><strong>Human review:</strong> Verification submissions are reviewed by authorized human administrators. The Service does not use third-party biometric face matching for this workflow unless a future update expressly discloses it.</li>
            <li><strong>Truthfulness:</strong> You must submit accurate, unaltered, current, lawfully possessed information. Fraudulent identification, deepfakes, stolen documents, another person's documents, manipulated images, or attempts to verify on behalf of someone else may result in permanent network restrictions, loss of appeal eligibility except where required by law or mistake is verified, and reporting to appropriate platforms or authorities.</li>
            <li><strong>No guarantee:</strong> Completion of verification does not guarantee access to any particular server, group, role, or community. Local operators retain control over local membership, subject to law and platform rules.</li>
          </ul>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">12</span>
            Radio, Utility &amp; Ancillary Features
          </h2>
          <p className="opacity-80 leading-relaxed">
            Features such as saved radio stations, utility commands, dashboards, or custom presence tools must be used lawfully and in compliance with third-party rights and platform rules. You are responsible for content streams or external media you choose to access through the Service.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">13</span>
            Service Integrity &amp; Suspension
          </h2>
          <p className="opacity-80 leading-relaxed">
            We may suspend keys, tokens, scans, enforcement, custom bots, accounts, communities, or integrations where necessary to prevent abuse, comply with third-party demands, investigate fraud, protect evidence, or maintain network integrity. We may also impose rate limits, reputation thresholds, feature restrictions, or verification requirements.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">14</span>
            Additional Liability Disclaimer
          </h2>
          <p className="opacity-80 leading-relaxed italic">
            BeSafe Network is a safety tool, not a guarantee of safety. We are not responsible for local moderation decisions, server losses, community reputation, member conduct, appeal outcomes, third-party platform enforcement, or damages arising from reliance on safety signals, except as required by law. The Master Terms' disclaimers, liability limits, and indemnification provisions apply fully.
          </p>
        </section>
      </div>

      <div className="text-center space-y-3">
        <p className="font-mono text-[10px] opacity-30 uppercase tracking-[0.2em]">
          End of Terms of Service
        </p>
        <p className="font-mono text-xs opacity-60">
          Legal contact: <a href="mailto:administration@chillboiostudios.com" className="underline hover:opacity-70">administration@chillboiostudios.com</a>
        </p>
        <p className="font-mono text-[10px] opacity-50 uppercase tracking-widest">
          Canonical documents: <a href="https://legal.chillboiostudios.com/terms/besafe-network/" target="_blank" rel="noreferrer" className="underline hover:opacity-70">legal.chillboiostudios.com</a>
        </p>
      </div>
    </div>
  );
}
