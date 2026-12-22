import React from 'react';
import { motion } from 'motion/react';
import { Shield, Lock, Eye, FileText, ExternalLink } from 'lucide-react';

export default function Privacy() {
  return (
    <div className="max-w-4xl mx-auto space-y-12 py-12">
      <div className="space-y-4 text-center">
        <div className="inline-block border border-[#141414] px-4 py-1 font-mono text-[10px] uppercase tracking-[0.3em] mb-4">
          Legal Document: CSP-PRI-002
        </div>
        <h1 className="text-6xl font-bold uppercase tracking-tighter">Privacy Policy</h1>
        <p className="opacity-70 font-mono text-xs uppercase tracking-widest">BeSafe Network Privacy Notice • Last Updated: December 22, 2026</p>
      </div>

      <div className="border-2 border-[#141414] p-6 md:p-8 bg-indigo-50/50 space-y-3">
        <p className="font-mono text-xs uppercase tracking-widest font-bold flex items-center gap-2">
          <FileText className="w-4 h-4" /> Canonical Legal Documents
        </p>
        <p className="text-sm opacity-80 leading-relaxed">
          This page mirrors the published BeSafe Network Privacy Notice, which supplements the CStudios Master
          Privacy Policy. The canonical versions of all CStudios legal documents are maintained at:
        </p>
        <ul className="font-mono text-xs space-y-2">
          <li>
            <a href="https://legal.chillboiostudios.com/privacy/besafe-network/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline hover:opacity-70">
              BeSafe Network Privacy Notice <ExternalLink className="w-3 h-3" />
            </a>
          </li>
          <li>
            <a href="https://legal.chillboiostudios.com/privacy/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline hover:opacity-70">
              CStudios Master Privacy Policy <ExternalLink className="w-3 h-3" />
            </a>
          </li>
          <li>
            <a href="https://legal.chillboiostudios.com/account-deletion/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline hover:opacity-70">
              Account &amp; Data Deletion Resource <ExternalLink className="w-3 h-3" />
            </a>
          </li>
        </ul>
      </div>

      <div className="border-2 border-[#141414] p-8 md:p-12 space-y-12 bg-white/50">
        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">01</span>
            Information We Collect
          </h2>
          <p className="opacity-80 leading-relaxed">
            To provide cross-platform safety and moderation services, we may collect and store:
          </p>
          <ul className="list-disc pl-6 space-y-2 opacity-80 text-sm">
            <li>Discord user IDs, usernames, guild/server IDs, server configuration settings, staff channel settings, moderation preferences, and enforcement modes</li>
            <li>Custom Discord bot tokens and related client configuration supplied by guild operators</li>
            <li>Custom banlist records, including target Discord user IDs, VRChat user IDs (<code className="bg-gray-100 px-1 py-0.5">usr_...</code>), list ownership, enforcement mode, and ban reasons</li>
            <li>VRChat user IDs, group IDs, account-linking state, group bot credentials, and VRChat two-factor authentication TOTP secrets where required for authorized automation</li>
            <li>Clinical Watchlist entries, internal investigator notes, severity classifications, evidence dossiers, screenshot links, proof files, and audit records</li>
            <li>Report reasons, evidence attachments, appeal communications, moderator messages, and case-history metadata</li>
            <li>Date-of-birth metadata, age-verification status, verification decision, reviewer decision timestamp, and related fraud-prevention metadata</li>
            <li>VRChat account-linking information, including friend-request verification codes, profile-bio verification checks, and linkage timestamps</li>
            <li>VRChat friend-list and mutual-group information scanned during mutuals background checks for new group members</li>
            <li>Radio station favorites and related utility preferences saved to an account</li>
            <li>Temporary age-verification submissions, including identity-document photos and live selfies</li>
            <li>Developer API applications, developer contact email addresses, key scopes, API usage metrics, audit logs, rate-limit events, and security events</li>
          </ul>
          <p className="opacity-80 leading-relaxed text-sm">
            <strong>Distribution platforms:</strong> When BeSafe Network is accessed through Apple, Google, Microsoft, or another distribution platform, that platform may process account, purchase, entitlement, installation, crash, device, and platform-support information under its own privacy policy. We may receive limited information needed to support installation, validate entitlements, diagnose crashes, or comply with platform requirements.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">02</span>
            How We Use the Information
          </h2>
          <p className="opacity-80 leading-relaxed">
            We use this information to:
          </p>
          <ul className="list-disc pl-6 space-y-2 opacity-80 text-sm">
            <li>Identify, warn about, restrict, or ban malicious actors across global and linked custom banlists</li>
            <li>Operate custom Discord bot instances, statuses, activities, slash commands, and moderation automation</li>
            <li>Execute bidirectional unban automation when bans are revoked, purged, or successfully appealed</li>
            <li>Calculate reputation, warning counts, Trust Index classifications, and safety signals</li>
            <li>Send real-time warnings, audit logs, staff alerts, and role pings to configured channels</li>
            <li>Manually review age-verification requests and synchronize verified or adult status where enabled</li>
            <li>Vet new VRChat group members through mutuals or friend-list scans where enabled by group owners</li>
            <li>Execute authorized emergency VRChat instance closures during raids or security incidents</li>
            <li>Operate user-saved radio station features inside Discord voice channels</li>
            <li>Investigate reports, appeals, fraud, ban evasion, integration abuse, and security incidents</li>
            <li>Enforce Developer API scopes, rate limits, and acceptable-use rules</li>
            <li>Comply with law, preserve evidence, and protect users, communities, and infrastructure</li>
          </ul>
          <p className="opacity-80 leading-relaxed text-sm">
            Mutuals-scan matches are intended as human-review alerts. They are not designed to auto-ban solely because of a friend or mutual-group association unless a separate, clearly configured enforcement feature applies.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">03</span>
            Public &amp; Shared Safety Information
          </h2>
          <p className="opacity-80 leading-relaxed">
            We do not sell personal information. However, public or semi-public safety information may be queryable through lookup tools, bot commands, connected dashboards, or Developer API endpoints. Depending on configuration, this may include whether a user is globally banned, public ban reasons, reputation indicators, warning counts, or trust classifications.
          </p>
          <p className="opacity-80 leading-relaxed">
            Custom banlists are restricted to linked servers or authorized nodes unless the list creator chooses an available public or shared mode. Server owners are responsible for using and displaying those signals lawfully and fairly. Restricted investigator notes, private evidence files, credentials, API secrets, and age-verification images are not public.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">04</span>
            Age-Verification Image Handling &amp; Purge Protocol
          </h2>
          <p className="opacity-80 leading-relaxed">
            Manual age verification is designed to minimize retention of sensitive images:
          </p>
          <ul className="list-disc pl-6 space-y-2 opacity-80 text-sm">
            <li>Identity-document photos and live selfie payloads are reviewed by authorized human administrators.</li>
            <li>They are not intentionally exposed to server owners, guild operators, external advertisers, or public API endpoints.</li>
            <li><strong>Purge on decision:</strong> Upon an approval or rejection decision, the review image payloads are deleted or unset from primary database storage. The retained record is limited to information such as date-of-birth metadata, verification status, decision, reviewer/audit timestamp, and fraud-prevention metadata.</li>
            <li>Backup systems, security logs, legal-preservation records, or fraud investigations may delay complete removal from all systems for a limited period where technically necessary.</li>
            <li>No system can be guaranteed to be risk-free, but this workflow is designed to reduce retention and disclosure risk.</li>
          </ul>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">05</span>
            Credential &amp; Secret Protection
          </h2>
          <p className="opacity-80 leading-relaxed">
            Custom Discord bot tokens, Developer API secrets, VRChat integration credentials, and VRChat TOTP keys are sensitive integration secrets. They are protected through access controls, authentication, audit restrictions, and encryption in transit.
          </p>
          <p className="opacity-80 leading-relaxed">
            You are responsible for rotating credentials you believe are compromised and for revoking integrations you no longer want active. Revoking or replacing a credential stops future use but does not erase historical audit or security logs.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">06</span>
            Retention
          </h2>
          <p className="opacity-80 leading-relaxed">
            We apply a minimum-necessary retention model, subject to safety and legal needs:
          </p>
          <ul className="list-disc pl-6 space-y-2 opacity-80 text-sm">
            <li><strong>Verification document and selfie images:</strong> Purged from primary storage immediately after an approval or rejection decision, subject to limited backup, security, legal, or fraud-investigation retention.</li>
            <li><strong>Verification codes and pending account-link requests:</strong> Expire after approximately 15 minutes unless the product states otherwise; deleted once verified, expired, or cancelled.</li>
            <li><strong>Mutuals background-check data:</strong> Processed transiently for matching and alerting where feasible; not intended for long-term storage except for alert/audit metadata and safety records.</li>
            <li><strong>Integration credentials and TOTP keys:</strong> Retained while the integration is active; deleted, overwritten, or rendered unusable after revocation, subject to backup rotation.</li>
            <li><strong>Reports, appeals, evidence, and investigator notes:</strong> Retained as needed for case review, enforcement, dispute resolution, audit, legal compliance, and prevention of repeat abuse.</li>
            <li><strong>Global ban records and severe-abuse evidence:</strong> May be retained indefinitely to prevent re-entry of malicious actors into protected networks.</li>
            <li><strong>API usage and audit metrics:</strong> Retained for operational, security, abuse-prevention, and billing periods as needed.</li>
            <li><strong>Radio favorites and utility settings:</strong> Retained until changed or deleted by the user, subject to backup retention.</li>
          </ul>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">07</span>
            Access Controls
          </h2>
          <p className="opacity-80 leading-relaxed">
            Administrative access is restricted to authorized personnel based on role and operational need. Controls may include multi-factor authentication, least-privilege access, audit logging, separation of duties, encryption, and internal approval requirements. We may limit or monitor access to evidence, credentials, verification systems, and enforcement tools.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">08</span>
            Automated &amp; Cross-Service Enforcement
          </h2>
          <p className="opacity-80 leading-relaxed">
            BeSafe data may be used across CStudios Services for safety, fraud prevention, security, ban-evasion detection, and enforcement. Likewise, severe-abuse signals from other CStudios Services may affect BeSafe records. Automated systems may classify risk or prioritize review, but community operators remain responsible for independent decisions.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">09</span>
            Your Choices &amp; Rights
          </h2>
          <p className="opacity-80 leading-relaxed">
            You may request access, correction, deletion, or review of personal information as described in the Master Privacy Policy. Requests involving safety records, evidence, ban entries, or fraud-prevention data may be limited where disclosure or deletion would compromise investigations, reveal enforcement methods, endanger others, or conflict with legal obligations.
          </p>
          <p className="opacity-80 leading-relaxed">
            You may revoke integrations, remove custom bot tokens, disconnect groups or servers, rotate keys, or stop using the Service. Some enforcement records may remain after disconnection. Account deletion instructions, including the email-based external deletion method, are available in the Account &amp; Data Deletion resource linked above.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-bold uppercase tracking-tight flex items-center gap-3">
            <span className="bg-[#141414] text-[#E4E3E0] px-2 py-0.5 text-sm font-mono">10</span>
            Contact
          </h2>
          <p className="opacity-80 leading-relaxed">
            For BeSafe privacy questions, verification questions, or data requests, contact <a href="mailto:administration@chillboiostudios.com" className="underline hover:opacity-70">administration@chillboiostudios.com</a> with the subject line <strong>"BeSafe Privacy Request"</strong>.
          </p>
        </section>
      </div>

      <div className="text-center space-y-3">
        <p className="font-mono text-[10px] opacity-30 uppercase tracking-[0.2em]">
          End of Privacy Policy
        </p>
        <p className="font-mono text-[10px] opacity-50 uppercase tracking-widest">
          Canonical documents: <a href="https://legal.chillboiostudios.com/privacy/besafe-network/" target="_blank" rel="noreferrer" className="underline hover:opacity-70">legal.chillboiostudios.com</a>
        </p>
      </div>
    </div>
  );
}
