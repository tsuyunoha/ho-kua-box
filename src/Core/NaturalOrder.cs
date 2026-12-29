using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace HoKuaBox
{
    /// <summary>和 Windows 檔案總管相同的排序，例如 2 排在 10 前面。</summary>
    public sealed class NaturalOrder : IComparer<string>
    {
        public static readonly NaturalOrder Instance = new NaturalOrder();
        static readonly bool Windows = Environment.OSVersion.Platform == PlatformID.Win32NT;

        [DllImport("shlwapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        static extern int StrCmpLogicalW(string a, string b);

        public int Compare(string a, string b)
        {
            var result = Windows ? StrCmpLogicalW(a, b) : Portable(a, b);
            return result != 0 ? result : string.CompareOrdinal(a, b);
        }

        static int Portable(string a, string b)
        {
            int i = 0, j = 0;
            while (i < a.Length && j < b.Length)
            {
                if (IsDigit(a[i]) && IsDigit(b[j]))
                {
                    var x = Number(a, ref i);
                    var y = Number(b, ref j);
                    if (x.Length != y.Length) return x.Length - y.Length;
                    var c = string.CompareOrdinal(x, y);
                    if (c != 0) return c;
                }
                else
                {
                    var c = char.ToLowerInvariant(a[i++]).CompareTo(char.ToLowerInvariant(b[j++]));
                    if (c != 0) return c;
                }
            }
            return (a.Length - i) - (b.Length - j);
        }

        static bool IsDigit(char c) => c >= '0' && c <= '9';

        static string Number(string s, ref int i)
        {
            var start = i;
            while (i < s.Length && IsDigit(s[i])) i++;
            return s.Substring(start, i - start).TrimStart('0');
        }
    }
}
