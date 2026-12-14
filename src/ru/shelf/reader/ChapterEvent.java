package ru.shelf.reader;

import java.math.BigDecimal;

/** A translation team is not part of a chapter's identity. */
final class ChapterEvent {
    private ChapterEvent() {}
    private static String number(String value) {
        String n=value.trim().replace(',', '.');
        return n.matches("[0-9]{1,6}([.][0-9]{1,6})?")
            ? new BigDecimal(n).stripTrailingZeros().toPlainString() : n;
    }
    static String key(String volume,String chapter) {
        return number(volume)+"|"+number(chapter);
    }
}
