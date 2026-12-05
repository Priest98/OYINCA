import Link from "next/link";

export function Ledger() {
  return (
    <section className="ls-band" aria-labelledby="ledger-title">
      <div className="ls-container">
        <h2 id="ledger-title" className="ls-heading">Two jobs are yours. The rest is Oyinca&rsquo;s.</h2>
        <div className="ls-ledger">
          <div>
            <h3>You</h3>
            <ul>
              <li>Make the video.</li>
              <li>Approve the post.</li>
            </ul>
          </div>
          <div className="ls-ledger-oyinca">
            <h3>Oyinca</h3>
            <ul>
              <li>Writes the caption and hashtags.</li>
              <li>Picks the time.</li>
              <li>Posts to TikTok.</li>
              <li>Learns from every post.</li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Against() {
  return (
    <section className="ls-band" aria-labelledby="against-title">
      <div className="ls-container">
        <h2 id="against-title" className="ls-heading">Most posts don&rsquo;t fail. They never get posted.</h2>
        <p className="ls-lede">
          You film something good, then the caption, the hashtags and the right time pile up, and it sits in your gallery.
          Oyinca isn&rsquo;t up against another app. It&rsquo;s up against &ldquo;I&rsquo;ll do it later&rdquo;, a messy posting week, and paying someone to do it for you.
        </p>
      </div>
    </section>
  );
}

const STEPS = [
  { title: "Add your content", alt: "Oyinca's upload screen, with a button to choose a video or photo" },
  { title: "Oyinca prepares the post", alt: "A prepared TikTok post with its caption and planned time, waiting for review" },
  { title: "You review it", alt: "One post open for review, with its caption, hashtags and Approve button" },
  { title: "It goes live on TikTok", alt: "Oyinca's calendar showing the post under Published, marked Live" },
];

export function Steps() {
  return (
    <section id="how-it-works" className="ls-band ls-band-sand" aria-labelledby="steps-title">
      <div className="ls-container">
        <h2 id="steps-title" className="ls-heading">From upload to posted in four steps</h2>
        <ol className="ls-steps">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <h3>{s.title}</h3>
              {/* eslint-disable-next-line @next/next/no-img-element -- static screenshot, sized by its attributes */}
              <img className="ls-step-shot" src={`/landing-step-${i + 1}.webp`} width={585} height={900} loading="lazy" decoding="async" alt={s.alt} />
            </li>
          ))}
        </ol>
        <p className="ls-steps-note">Real app screens, with sample data.</p>
      </div>
    </section>
  );
}

export function Control() {
  return (
    <section id="control" className="ls-band" aria-labelledby="control-title">
      <div className="ls-container ls-split">
        <div>
          <h2 id="control-title" className="ls-heading">Nothing goes out until you say so.</h2>
          <p className="ls-lede">Every post waits for your approval.</p>
        </div>

        <figure className="ls-shot">
          {/* eslint-disable-next-line @next/next/no-img-element -- static screenshot, sized by its attributes */}
          <img
            src="/landing-approval.webp"
            width={780}
            height={1000}
            decoding="async"
            alt="Oyinca's approval screen for a TikTok photo: the caption, who can view it (Everyone selected), the comment and disclosure choices, and the Approve button"
          />
          <figcaption>The real approval screen, with sample data.</figcaption>
        </figure>
      </div>
    </section>
  );
}

export function Learning() {
  return (
    <section className="ls-band ls-band-sand ls-learning" aria-labelledby="learning-title">
      <div className="ls-container">
        <h2 id="learning-title" className="ls-heading">It learns from the edits you make.</h2>
        <div className="ls-edit">
          <div className="ls-edit-row">
            <span className="ls-edit-label">Oyinca wrote</span>
            <del>Big news for our kitchen family!!! We are so excited to finally share the brand new jollof recipe everyone has been asking about for months</del>
          </div>
          <div className="ls-edit-row">
            <span className="ls-edit-label">You changed it to</span>
            <ins>Our new jollof recipe is here.</ins>
          </div>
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
        <Link href="/register?plan=FREE" className="ls-btn ls-btn-on-navy">Start free</Link>
      </div>
    </section>
  );
}
