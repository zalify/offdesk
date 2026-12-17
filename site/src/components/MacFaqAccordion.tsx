"use client";

import * as React from "react";
import {
  Accordion,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Frame, FramePanel } from "@/components/ui/frame";

export interface MacFaqAccordionProps {
  items: readonly [string, string][];
}

export function MacFaqAccordion({
  items,
}: MacFaqAccordionProps): React.ReactElement {
  return (
    <Frame className="mt-4">
      <FramePanel className="px-5 py-1">
        <Accordion>
          {items.map(([question, answer], idx) => (
            <AccordionItem key={idx} value={`faq-${idx}`}>
              <AccordionTrigger>
                <span dangerouslySetInnerHTML={{ __html: question }} />
              </AccordionTrigger>
              <AccordionPanel>
                <div dangerouslySetInnerHTML={{ __html: answer }} />
              </AccordionPanel>
            </AccordionItem>
          ))}
        </Accordion>
      </FramePanel>
    </Frame>
  );
}
