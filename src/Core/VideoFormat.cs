using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;

namespace MediaLibraryViewer
{
    /// <summary>直接讀 MP4、MOV、MKV、WebM 開頭的資料，不用解碼影片：影像格式、畫質，以及可以馬上跳過去的時間。</summary>
    public sealed class VideoFormat
    {
        /// <summary>hevc：H.265；h264：10 位元以上的 H.264；其他或看不出來是 null。</summary>
        public string Codec { get; private set; }
        /// <summary>畫面實際的寬和高，直拍的影片已經轉正。看不出來是 0。</summary>
        public int Width { get; private set; }
        public int Height { get; private set; }
        /// <summary>完整畫面（關鍵影格）的時間，單位是秒。從這些地方開始播放，不用先解碼前面的畫面。</summary>
        public double[] Keyframes { get; private set; } = new double[0];

        readonly Stream s;
        readonly bool wantKeyframes;

        VideoFormat(Stream stream, bool keyframes) { s = stream; wantKeyframes = keyframes; }

        /// <summary>讀不懂的檔案會得到空的結果。</summary>
        public static VideoFormat Read(string file, bool keyframes = false)
        {
            using (var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 16384))
            {
                var format = new VideoFormat(stream, keyframes);
                try
                {
                    var type = Path.GetExtension(file).ToLowerInvariant();
                    if (type == ".mkv" || type == ".webm") format.Matroska();
                    else if (type == ".mp4" || type == ".m4v" || type == ".mov") format.Boxes(stream.Length, 0, null);
                }
                catch (EndOfStreamException) { } // 檔案不完整
                catch (InvalidDataException) { }
                return format;
            }
        }

        // ---------- MP4、MOV：一層一層的盒子，開頭 4 個位元組是長度，接著 4 個字母是名稱 ----------

        sealed class Track
        {
            public bool Video, Turned;
            public long Scale, Start;     // 每秒幾個單位、從哪個時間開始播放
            public long Durations, Offsets, Syncs; // 三張表在檔案裡的位置，0 是沒有
        }

        void Boxes(long end, int depth, Track track)
        {
            while (depth < 8 && s.Position + 8 <= end)
            {
                var start = s.Position;
                var size = Number(4);
                var name = Encoding.ASCII.GetString(Bytes(4));
                if (size == 1) size = Number(8);
                else if (size == 0) size = end - start;
                if (size < 8 || size > end - start) return;
                var next = start + size;
                switch (name)
                {
                    case "trak":
                        var own = new Track();
                        Boxes(next, depth + 1, own);
                        if (own.Video && wantKeyframes && Keyframes.Length == 0) ReadKeyframes(own);
                        break;
                    case "moov": case "mdia": case "minf": case "stbl": case "edts":
                        Boxes(next, depth + 1, track);
                        break;
                    case "tkhd":
                        Skip(Number(1) == 1 ? 51 : 39);
                        track.Turned = Number(4) == 0; // 轉 90 度的影片，矩陣的第一個數字是 0
                        break;
                    case "elst":
                        var wide = Number(1) == 1;
                        s.Position += 3;
                        for (var left = Number(4); left > 0 && s.Position < next; left--)
                        {
                            s.Position += wide ? 8 : 4;
                            var at = wide ? Number(8) : (int)Number(4);
                            s.Position += 4;
                            if (at >= 0) { track.Start = at; break; } // -1 是開頭的空白
                        }
                        break;
                    case "mdhd":
                        Skip(Number(1) == 1 ? 19 : 11);
                        track.Scale = Number(4);
                        break;
                    case "hdlr":
                        s.Position += 8;
                        track.Video |= Encoding.ASCII.GetString(Bytes(4)) == "vide";
                        break;
                    case "stsd": if (track.Video && Width == 0) Sample(next, track); break;
                    case "stts": track.Durations = s.Position + 4; break;
                    case "ctts": track.Offsets = s.Position + 4; break;
                    case "stss": track.Syncs = s.Position + 4; break;
                }
                s.Position = next;
            }
        }

        void Sample(long end, Track track)
        {
            s.Position += 12; // 版本、數量、第一筆的長度
            var codec = Encoding.ASCII.GetString(Bytes(4));
            s.Position += 24;
            int width = (int)Number(2), height = (int)Number(2);
            Width = track.Turned ? height : width;
            Height = track.Turned ? width : height;
            if (codec == "hvc1" || codec == "hev1" || codec == "dvh1" || codec == "dvhe") Codec = "hevc";
            if (codec != "avc1" && codec != "avc3") return;
            s.Position += 50; // 其他固定欄位，後面是 avcC
            while (s.Position + 10 <= end)
            {
                var at = s.Position;
                var length = Number(4);
                if (Encoding.ASCII.GetString(Bytes(4)) == "avcC") { s.Position++; if (Number(1) >= 110) Codec = "h264"; return; }
                if (length < 8) return;
                s.Position = at + length;
            }
        }

        void ReadKeyframes(Track track)
        {
            if (track.Syncs == 0 || track.Durations == 0 || track.Scale == 0) return;
            s.Position = track.Syncs;
            var samples = new List<long>();
            for (var left = Number(4); left > 0; left--) samples.Add(Number(4));
            // 兩張表都是「連續幾格、每格多少」，和關鍵影格一起往後走
            var times = new double[samples.Count];
            Walk(track.Durations, samples, (i, sum, each, extra) => times[i] = sum + each * extra);
            if (track.Offsets != 0) Walk(track.Offsets, samples, (i, sum, each, extra) => times[i] += (int)each);
            Keyframes = times.Select(t => Math.Max(0, (t - track.Start) / track.Scale)).ToArray();
        }

        void Walk(long table, List<long> samples, Action<int, double, long, long> found)
        {
            s.Position = table;
            long first = 1;
            double sum = 0;
            var i = 0;
            for (var left = Number(4); left > 0 && i < samples.Count; left--)
            {
                long count = Number(4), each = Number(4);
                for (; i < samples.Count && samples[i] < first + count; i++) found(i, sum, each, samples[i] - first);
                first += count;
                sum += (double)count * each;
            }
        }

        // ---------- MKV、WebM：每個元素是代號、長度、內容 ----------

        long cues, scale = 1000000, video;

        void Matroska()
        {
            if (Id() != 0x1A45DFA3) return;
            var head = Size();
            s.Position += head;
            if (Id() != 0x18538067) return;
            Size();
            var segment = s.Position;
            var times = new List<double>();
            Elements(s.Length, id =>
            {
                if (id == 0x1F43B675) return false; // 從這裡開始是影片內容
                return Segment(id, times);
            });
            if (wantKeyframes && times.Count == 0 && cues > 0 && segment + cues < s.Length)
            {
                s.Position = segment + cues;
                if (Id() == 0x1C53BB6B) { var size = Size(); Elements(s.Position + size, id => Segment(id, times)); }
            }
            Keyframes = times.Select(t => t * scale / 1e9).ToArray();
        }

        long number, type, width, height, seekId, seekAt, time;
        string codec;

        /// <returns>要不要繼續讀後面的元素。</returns>
        bool Segment(long id, List<double> times)
        {
            var size = length;
            var end = s.Position + size;
            Func<long, bool> inner = i => Segment(i, times);
            switch (id)
            {
                case 0x114D9B74: case 0x1549A966: case 0x1654AE6B: case 0xE0: Elements(end, inner); break;
                case 0x1C53BB6B: if (wantKeyframes) Elements(end, inner); break;
                case 0x4DBB:
                    Elements(end, inner);
                    if (seekId == 0x1C53BB6B) cues = seekAt;
                    break;
                case 0xAE:
                    number = type = width = height = 0;
                    codec = "";
                    Elements(end, inner);
                    if (type != 1 || video != 0) break;
                    video = number;
                    Width = (int)width;
                    Height = (int)height;
                    if (codec.StartsWith("V_MPEGH/")) Codec = "hevc";
                    break;
                case 0xBB: Elements(end, inner); break;
                case 0xB7: number = 0; Elements(end, inner); if (number == video) times.Add(time); break;
                case 0x53AB: seekId = Number((int)size); break;
                case 0x53AC: seekAt = Number((int)size); break;
                case 0x2AD7B1: scale = Number((int)size); break;
                case 0xD7: case 0xF7: number = Number((int)size); break;
                case 0x83: type = Number((int)size); break;
                case 0xB0: width = Number((int)size); break;
                case 0xBA: height = Number((int)size); break;
                case 0xB3: time = Number((int)size); break;
                case 0x86: if (size < 100) codec = Encoding.ASCII.GetString(Bytes((int)size)); break;
            }
            return true;
        }

        long length; // 目前這個元素的長度

        void Elements(long end, Func<long, bool> each)
        {
            while (s.Position + 2 <= end)
            {
                var id = Id();
                var size = length = Size();
                var next = s.Position + size;
                if (next > s.Length || !each(id)) return;
                s.Position = next;
            }
        }

        long Id()
        {
            var first = Number(1);
            for (var more = 0; more < 4; more++)
                if ((first & 0x80 >> more) != 0) return more == 0 ? first : first << 8 * more | Number(more);
            throw new InvalidDataException();
        }

        long Size()
        {
            var first = Number(1);
            for (var more = 0; more < 8; more++)
                if ((first & 0x80 >> more) != 0)
                {
                    first &= 0x7F >> more;
                    return more == 0 ? first : first << 8 * more | Number(more);
                }
            throw new InvalidDataException();
        }

        // ---------- 讀取 ----------

        void Skip(int bytes) => s.Position += bytes;

        long Number(int bytes)
        {
            if (bytes < 0 || bytes > 8) throw new InvalidDataException();
            long n = 0;
            for (var i = 0; i < bytes; i++)
            {
                var b = s.ReadByte();
                if (b < 0) throw new EndOfStreamException();
                n = n << 8 | (long)b;
            }
            return n;
        }

        byte[] Bytes(int count)
        {
            var bytes = new byte[count];
            for (var i = 0; i < count; i++) bytes[i] = (byte)Number(1);
            return bytes;
        }
    }
}
