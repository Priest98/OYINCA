import Link from "next/link";
import { Check, ChevronDown } from "lucide-react";

export function Ledger() {
  return (
    <section className="ls-band" aria-labelledby="ledger-title">
      <div className="ls-container">
        <h2 id="ledger-title" className="ls-heading">Two jobs are yours. The rest is Oyinca&rsquo;s.</h2>
        <div className="ls-ledger">
          <div>
            <h3>You</h3>
            <ul>
              <li>Make the video and upload it, or drop it in a Google Drive folder.</li>
              <li>Approve the post, or change anything first.</li>
            </ul>
          </div>
          <div className="ls-ledger-oyinca">
            <h3>Oyinca</h3>
            <ul>
              <li>Watches the video and works out what it is about.</li>
              <li>Writes the caption and picks 3 to 8 hashtags in your brand&rsquo;s voice.</li>
              <li>Suggests a posting time based on when your audience is active.</li>
              <li>Posts to TikTok with the privacy and comment settings you chose.</li>
              <li>Reads how each post performs and uses it for the next draft.</li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

const STEPS = [
  { title: "Add your content", text: "Upload photos or videos (MP4, MOV or WebM up to 14 MB), or connect a Google Drive folder." },
  { title: "Oyinca prepares the post", text: "A caption, hashtags and a suggested time, usually in under a minute." },
  { title: "You review it", text: "Edit the caption, choose who can view it, allow comments and disclose promotional content." },
  { title: "It goes live on TikTok", text: "Share it now or schedule it. Oyinca checks with TikTok until the post is live." },
];

export function Steps() {
  return (
    <section id="how-it-works" className="ls-band ls-band-sand" aria-labelledby="steps-title">
      <div className="ls-container">
        <h2 id="steps-title" className="ls-heading">From upload to posted in four steps</h2>
        <ol className="ls-steps">
          {STEPS.map((s) => (
            <li key={s.title}>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Box({ on, off }: { on?: boolean; off?: boolean }) {
  return (
    <span className="ls-box" data-on={on || undefined} data-off={off || undefined} aria-hidden="true">
      {on && <Check className="h-3 w-3" strokeWidth={3} />}
    </span>
  );
}

export function Control() {
  return (
    <section id="control" className="ls-band" aria-labelledby="control-title">
      <div className="ls-container ls-split">
        <div>
          <h2 id="control-title" className="ls-heading">Nothing goes out until you say so.</h2>
          <p className="ls-lede">
            Every post waits in your approval queue. You see exactly what TikTok will receive, and you
            can change any of it before it goes live.
          </p>
          <ul className="ls-points">
            <li><strong>You choose the audience.</strong> Everyone, followers or only you, and whether people can comment, duet or stitch.</li>
            <li><strong>You disclose promotions.</strong> Mark posts that promote your brand or a partner, and TikTok labels them for you.</li>
            <li><strong>You connect on TikTok&rsquo;s own screen.</strong> TikTok shows you every permission Oyinca asks for, and you can disconnect at any time.</li>
            <li><strong>Autopilot is optional.</strong> On paid plans Oyinca plans and schedules for you. TikTok asks you to OK each post, so Autopilot posts there wait for one tap. It is off until you turn it on.</li>
          </ul>
        </div>

        <div className="ls-panel" role="img" aria-label="Example of Oyinca's review panel for a TikTok post">
          <div className="ls-panel-head">
            <span className="ls-avatar" aria-hidden="true">AK</span>
            <span>Posting to TikTok as <strong>Ada&rsquo;s Kitchen</strong></span>
          </div>
          <div className="ls-panel-body">
            <div>
              <div className="ls-field-label">Caption</div>
              <p>Three things I wish I knew before opening my small kitchen. #smallbusiness #founderstory</p>
            </div>
            <div>
              <div className="ls-field-label">Who can view this video</div>
              <div className="ls-fake-select"><span>Followers</span><ChevronDown className="h-4 w-4" aria-hidden="true" /></div>
            </div>
            <div>
              <div className="ls-field-label">Allow users to</div>
              <div className="ls-checks">
                <span className="ls-check"><Box on />Comment</span>
                <span className="ls-check"><Box />Duet</span>
                <span className="ls-check"><Box />Stitch</span>
              </div>
            </div>
            <div className="ls-checks"><span className="ls-check"><Box on />Disclose: promotes my own brand</span></div>
            <p className="ls-note">By posting, you agree to TikTok&rsquo;s Music Usage Confirmation.</p>
          </div>
          <div className="ls-panel-foot">
            <span>Edit</span>
            <span data-primary="">Share</span>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Learning() {
  return (
    <section className="ls-band ls-band-sand" aria-labelledby="learning-title">
      <div className="ls-container">
        <h2 id="learning-title" className="ls-heading">It learns from the edits you make.</h2>
        <p className="ls-lede">
          Oyinca keeps track of your tone, the words you avoid and what your audience responds to.
          Your changes teach it faster than any settings page.
        </p>
        <div className="ls-edit">
          <div className="ls-edit-row">
            <span className="ls-edit-label">Oyinca wrote</span>
            <del>Big news for our kitchen family!!! We are so excited to finally share the brand new jollof recipe everyone has been asking about for months</del>
          </div>
          <div className="ls-edit-row">
            <span className="ls-edit-label">You changed it to</span>
            <ins>Our new jollof recipe is here.</ins>
          </div>
          <p className="ls-edit-result">Make a few edits like this and Oyinca starts writing shorter captions on its own.</p>
        </div>
      </div>
    </section>
  );
}

export function Close() {
  return (
    <section className="ls-close" aria-labelledby="close-title">
      <div className="ls-container">
        <h2 id="close-title" className="ls-heading">Start with one video.</h2>
        <p>Upload it, read what Oyinca prepares, and decide whether it posts. The Free plan is yours to keep.</p>
        <Link href="/register?plan=FREE" className="ls-btn ls-btn-on-navy">Start free</Link>
      </div>
    </section>
  );
}
