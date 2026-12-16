var cases = new (string Url, bool Allowed)[]
{
    ("https://quiznexa-student.vercel.app/?kiosk=1#/sign-in", true),
    ("https://QUIZNEXA-STUDENT.VERCEL.APP:443/#/scheduled-exams", true),
    ("http://quiznexa-student.vercel.app/", false),
    ("https://quiznexa-student.vercel.app:444/", false),
    ("https://quiznexa-teacher.vercel.app/", false),
    ("https://quiznexa-student.vercel.app.example.org/", false),
    ("https://fake@quiznexa-student.vercel.app/", false),
    ("https://quiznexa-student.vercel.app@example.org/", false),
    ("file:///C:/Windows/win.ini", false),
    ("mailto:test@example.org", false),
    ("javascript:alert(1)", false),
    ("/relative-only", false)
};
foreach (var (url, allowed) in cases)
    if (ExamPolicy.IsStudentOrigin(url) != allowed)
        throw new Exception($"Unexpected navigation decision for {url}");
Console.WriteLine($"{cases.Length} navigation policy checks passed.");
