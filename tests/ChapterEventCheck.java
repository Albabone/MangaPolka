package ru.shelf.reader;

public final class ChapterEventCheck {
    public static void main(String[] args) {
        if(!ChapterEvent.key("01","1.00").equals(ChapterEvent.key("1","1")))throw new AssertionError();
        if(ChapterEvent.key("1","1").equals(ChapterEvent.key("2","1")))throw new AssertionError();
        if(ChapterEvent.key("","1.03").equals(ChapterEvent.key("","1.3")))throw new AssertionError();
        if(!ChapterEvent.key("","0,30").equals("|0.3"))throw new AssertionError();
    }
}
