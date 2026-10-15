"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { FAQ_ITEMS } from "./faq-items";

export default function FAQ() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <section id="faq" className="ls-band" aria-labelledby="faq-title">
      <div className="ls-container">
        <h2 id="faq-title" className="ls-heading">Questions people ask first</h2>
        <div className="ls-faq">
          {FAQ_ITEMS.map((item, index) => {
            const open = openIndex === index;
            const id = `faq-answer-${index}`;
            return (
              <div key={item.q} className="ls-faq-item">
                <h3>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={id}
                    onClick={() => setOpenIndex(open ? null : index)}
                  >
                    <span>{item.q}</span>
                    <ChevronDown className="h-5 w-5" aria-hidden="true" />
                  </button>
                </h3>
                <p id={id} className="ls-faq-answer" hidden={!open}>{item.a}</p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
